---
status: proposed
description: Domain model (accounts, songs, shares, tab documents) and server-authoritative storage with IndexedDB cache/outbox sync rules.
---

# 03 — Data Model & Storage

Doc revision: v0.28

## Domain model (v1)

```
Account  (server-side; mirrored in local cache for UI)
  id: string (uuid, server-assigned)
  username: string            # login identity; owner component of share
                              # URLs (/@<username>/<song-slug>); permanent
                              # (no rename, 05 Q9; freed only if the
                              # account is deleted — SR-5); Linux-style
                              # rules: lowercase a-z, digits, '-', '_';
                              # starts with a letter; 3–32 chars;
                              # unique among accounts (server-enforced;
                              # `username_taken`, 02);
                              # reserved list — initial set (canonical
                              # copy lives in server config, extendable):
                              # api, admin, root, www, static, assets,
                              # mail, support, help, login, signup,
                              # register, settings, account, user, users,
                              # search, share, public, docs, cdn, status,
                              # test, dev, postmaster, webmaster,
                              # hostmaster, abuse — a reserved name →
                              # 400 `username_reserved` (02 error contract;
                              # the list is public, so blocking leaks no
                              # account existence)
  email: string               # REQUIRED; verified via link (Gmail SMTP
                              # relay); used for password reset; unique
                              # per account (server-enforced; registration
                              # with a taken email → 409 `email_taken`,
                              # 02 error contract). VARCHAR(255) width
                              # bound (P2.2 review family — over-width →
                              # 400 `validation_error`, never SQLSTATE
                              # 22001 → 500); counted in CHARACTERS
                              # (mb_strlen), not UTF-16 units
  passwordHash: string        # PHP password_hash output (argon2/bcrypt);
                              # never returned by the API, never logged
  emailVerifiedAt: ISO-8601 | null
                              # null until the verification link is
                              # consumed (FR-1.1.1); login blocked while
                              # null (`email_unverified`, 02)
  displayName: string         # VARCHAR(64) width bound (same family);
                              # trimmed non-empty at the settings
                              # endpoint (02); counted in characters
  createdAt: ISO-8601
  settings: { defaultInstrument, theme, allowTefDownload, ... }
                              # allowTefDownload = account-wide default for
                              # viewer .tef downloads (05 FR-10.1.3);
                              # theme = 'dark' | 'light' (P3.6 — 02
                              # §Backend PUT /api/account/settings; any
                              # other value → 400 validation_error).
                              # Persistence posture: signed-in sessions
                              # persist server-side; the DEVICE choice
                              # (localStorage 'stringtab.theme' + the
                              # pre-paint script in index.html) is the
                              # anonymous/local-only posture AND the pre-
                              # server fallback; boot adoption: the
                              # account theme wins at sign-in (the id-
                              # keyed guard never clobbers a fresher
                              # local choice); a failed sync keeps the
                              # device choice and warns. FR-7.3 pins no
                              # system-preference tier — dark/light only.
                              # defaultInstrument = post-v1 backlog (06) —
                              # no v1 phase schedules it

Song
  id: string (uuid, client-generated at creation; login required — no
       guest songs, see 02 §Sync model)
  accountId: string
  version: number             # optimistic-concurrency counter (server-blessed)
  title: string
  slug: string                # URL-safe slug for share URLs, unique per
                              # username; assigned at creation (auto-
                              # derived from the title); editable
                              # thereafter (05 FR-1.2.5);
                              # old slugs redirect (05 Q10 resolved).
                              # Collision with any of the user's current
                              # songs -> 409 `slug_taken` (02 error
                              # contract); UI suggests an alternative.
                              # Re-taking the user's own former slug is
                              # allowed: the new song wins and the
                              # conflicting slug_history redirect entry
                              # is removed
  artist?: string
  album?: string
  createdAt / updatedAt: ISO-8601
  document: TabDocument        # the editor's in-memory model

Share  (server-side; read-only grants — see 05 F10)
  id: string (uuid)
  songId: string
  grant: { kind: "public" } | { kind: "user", accountId: string }
                              # user-kind grants target existing accounts
                              # only (else `user_not_found`, 02 error
                              # contract) and are cascade-deleted when
                              # the recipient account is deleted (SR-5)
  allowDownload?: boolean     # per-grant download override; default =
                              # account allowTefDownload setting. Set
                              # via `POST /api/songs/{id}/share` body
                              # or `PUT /api/songs/{id}/share/{shareId}`
                              # (02 contract); the per-song UI toggle
                              # (05 FR-10.1.3) sets/clears it on all of
                              # the song's current grants. Enforced
                              # server-side at
                              # `GET /api/public/@{username}/{songSlug}/tef`
                              # (02; disabled → 403 `download_disabled`)
  createdAt: ISO-8601

Token  (server-side; registration-verification + password-reset tokens —
       02 §Backend token policy; FR-1.1.1 / FR-1.1.6)
  id: string (uuid)
  accountId: string
  kind: "verify" | "password-reset"
  tokenHash: string           # stored hashed; the raw token exists
                              # only in the emailed link. Scheme (P2.1
                              # gap-fill, reported): SHA-256, NOT
                              # password_hash() — consumption finds the
                              # row BY its hash, so the lookup must be
                              # indexable and bcrypt's per-row salt
                              # defeats that. Passwords keep
                              # password_hash() — that trade-off is
                              # about one secret per row, not lookups.
  expiresAt: ISO-8601         # lifetimes: VERIFY_TOKEN_TTL_HOURS (48) /
                              # RESET_TOKEN_TTL_MINUTES (60), .env.example
  consumedAt: ISO-8601 | null # single-use — consumed tokens are invalid
                              # server-side; expired/consumed/unknown →
                              # `verification_token_invalid` (verify) or
                              # `reset_token_invalid` (reset confirm — 02
                              # error contract; the FR-1.1.6 reset-failure
                              # path covers relay outages, not validity)
  createdAt: ISO-8601
  # Housekeeping: expired/consumed rows are purged by a scheduled
  # server-side job (06 P2.2) — no client visibility, no API surface

TabDocument  (mirrors TEF structure — see 04)
  tempo: TempoEvent[]           # tempo map, first entry = initial BPM
  timeSignatures: TimeSignature[]  # song-wide time-signature change events
                                # (measure-anchored; applies to all tracks)
                                # — AUTHORITATIVE single source (v0.25):
                                # the effective per-measure value is
                                # computed by the layout engine (P1.4),
                                # never stored per measure
  keySignatures?: KeySignature[]  # song-wide key-signature change events
                                # (measure-anchored; applies to all
                                # tracks) — same authoritative rule;
                                # replaces Measure.attributes.key (v0.25);
                                # absent = no key set (FR-3.1.2)
  chords?: ChordEvent[]         # chord symbols/diagrams per position (v1 —
                                # 05 F11); TEF encoding confirmed Phase 0.
                                # P3.3 decode deltas (types.ts carries the
                                # same wording; tef-format-notes §18):
                                # ChordEvent = {measureIndex, symbol,
                                # position, trackId?} — position is the
                                # sixteenth-grid beat position within the
                                # measure (FR-11.1; the FR-12.7.3 centering
                                # anchor; v2 imports snap to it — §18b);
                                # trackId anchors the event to the track
                                # whose chord line carries it (TEF anchors
                                # chord components to a string, which
                                # resolves to a track); ABSENT trackId =
                                # song-wide (renders on every track view)
  chordDefinitions?: ChordDefinition[]
                                # the source file's chord-def catalog (TEF
                                # chord-defs section — §18a): {name, frets?}
                                # per-string frets in tab-line order, null/
                                # 0xff = unused, empty name = name-only
                                # shape (legal file data — the corpus
                                # writers emit them). App-created songs
                                # carry NO catalog: the serializer appends
                                # name-only defs for event symbols (§18c).
                                # The built-in FR-11.2 render library is a
                                # SEPARATE asset (src/core/chords), NOT
                                # this field. Closes the types.ts delta
                                # ("03 has no def-catalog field" —
                                # reported at P3.3).
  repeats?: RepeatMarker[]
                                # measure-level repeat markers (P5.11,
                                # 06 §P5.11 — repeating sections; 05
                                # FR-12.7.4): song-wide, measure-anchored
                                # (the timeSignatures/keySignatures/chords
                                # pattern — repeats are a PERFORMANCE
                                # structure spanning every track; the §19c
                                # divergence model makes per-track measure
                                # identity fragile). RepeatMarker =
                                # {measureIndex, kind: 'start'|'end',
                                # count?} — at most one marker per
                                # (measureIndex, kind) (a measure may carry
                                # a start AND an end: the one-measure repeat
                                # region). count = total passes (end markers
                                # only; absent = 2 — the standard repeat;
                                # 1 = notation-only). Pairing is greedy
                                # first-end-wins, no nesting (v1): unpaired
                                # markers RENDER but never EXPAND in
                                # playback (a legitimate mid-edit state —
                                # validation flags shape, not pairing).
                                # TEF carry (recorded, P5.11): no attributed
                                # native token exists in either family
                                # (§16b clean-room rule) — model-created
                                # markers ride the serializer's
                                # carriedExtras channel hex-exact + warn;
                                # THIS model (IDB cache / sync JSON) is the
                                # native round-trip home. Absent = no
                                # repeats (the 03 optional shape).
  texts?: TextSection[]
                                # document-level text sections
                                # (P5.12, 06 §P5.12 — the §18f v2-text
                                # graduation; §22 position recovery):
                                # song-wide, document order, TextSection
                                # = {text, measureIndex?, slotOffset?}.
                                # measureIndex is OPTIONAL — the v2 text
                                # RECORDS carry no position bytes (§18f),
                                # but the PLACEMENTS ride the v2 0x1d /
                                # v3 0x39 position components (§22), so
                                # carry-derived sections ARE anchored
                                # wherever the file carries a reference;
                                # ONLY records the file never references
                                # stay unpositioned — and unpositioned
                                # text renders NOWHERE (owner decision
                                # 2026-12-26, tef-format-notes §22e:
                                # created-but-unplaced text is
                                # model/carry-only — lossless re-import
                                # restores it; a text-line
                                # list/placement surface is the recorded
                                # follow-up, NOT built). A present
                                # anchor rides the song-wide measure remap
                                # (insert shifts, delete drops at the
                                # deleted measure; UNPOSITIONED sections
                                # survive every measure op).
                                # slotOffset is OPTIONAL — the within-
                                # measure slot (onset grid) when the stream
                                # gives the position honestly (§22); absent
                                # = the measure grid origin.
                                # `text` may carry '\n' (owner ruling,
                                # tef-format-notes §22f: every anchored
                                # section shares the band's row 0 at its
                                # own x; the '\n' segments stack DOWNWARD
                                # from row 0 — segment k at row k; empty
                                # segments render no line and reserve no
                                # band space).
                                # THE SERIALIZER'S SINGLE SOURCE OF TRUTH:
                                # when the field is DEFINED, the v3 text-
                                # events bodies regenerate from the model
                                # and the import carry spans are consumed
                                # (NO double carry — tef-format-notes §21);
                                # an EXPLICIT EMPTY list is legal and kept
                                # (collapsing it to absent would re-arm the
                                # legacy carry path). ABSENT = no text (a
                                # pre-P5.12 document — the serializer falls
                                # back to migrating the carry spans).
                                # Chord names in text stay EXCLUDED from
                                # the chord model (§18f decision unchanged).
                                # Per-note lyrics remain v2 (Q2 — reserved
                                # Note.lyric field).
  tracks: Track[]
  masterVolume?: number

Track
  id: string
  name: string
  instrument: InstrumentRef    # see below — kind-dependent
  connected: boolean           # TEF "connected" flag
  measures: Measure[]

InstrumentRef  (fretted kind only in scope — see 02 "Instrument
               abstraction"; keyboard kind is a reserved extension point,
               piano removed in v0.11)
  FrettedInstrument            # guitar, bass, mandolin, banjo, …
    kind: "fretted"
    instrumentId: string       # registry key, e.g. "guitar", "banjo-5"
    tuning: Tuning             # per string (or course) semitone value
    capo?: number
    courses?: number           # mandolin/banjo: strings grouped in courses
    droneString?: number       # banjo: 0-based internal index of the
                               # short drone string; excluded from course
                               # grouping (FR-8.2.2). Internal numbering
                               # is course-ordered for course instruments
                               # (see Tuning — NOT pitch-monotonic).
                               # PINNED (v0.26; notes §8/§10): drone =
                               # last internal index (Open G: 4 = g4);
                               # see "Notes on fidelity" → string-index
                               # mapping

Tuning
  strings: number[]            # semitone values per string. Ordering
                               # invariant (v0.26 amendment): low→high by
                               # open pitch for NON-course instruments
                               # (guitar std = E2..E4); COURSE-ORDERED
                               # for course instruments — the lower
                               # string of each course first, courses
                               # ordered low→high. Individual pitches
                               # need NOT ascend: the mandolin octave
                               # preset stores [55, 67, 62, 74, 69, 81,
                               # 76, 88] (G3 G4 D4 D5 A4 A5 E5 E6) because
                               # the pinned course pairing forces
                               # course-ordered storage (P1 review item
                               # 1; core/model/types.ts carries the same
                               # wording). Downstream (layout P1.4, TEF
                               # import P2.6) derive from the preset's
                               # courses/droneStringIndex, never from raw
                               # index order.
  names?: string[]             # display names ("E", "A", ...)

Measure
  clef: Treble | Tab | None    # v1 renders tab clef (fretted instruments)
  voices: Voice[]              # v1: single voice per measure
  # v0.25: `attributes {timeSignature?, key?}` removed — notation
  # attributes are song-wide document-level lists (TabDocument above)

Voice
  notes: Note[]                # ordered, may include rests

Note — fretted instruments
  string: number               # 0-based; UI shows course/string 1 = top
  fret: number                 # -1 = rest (string ignored — see Notes on fidelity)
  chordMember?: boolean        # post-P3.6 owner directive: this note sounds
                               # at the SAME onset as the preceding note — a
                               # chord stack (strum stop). A run = an onset
                               # plus its consecutive members: one start
                               # slot, one stem/beam, zero width contribution
                               # (the layout cursor advances once per run).
                               # TEF carries stacks natively (both families'
                               # components are positioned): the builder groups
                               # same-position same-duration components (guard:
                               # never at the last grid position — the §16e
                               # clamp pile-up — and never in a measure whose
                               # sequential width overflows); the serializer
                               # re-emits a member at its run leader's
                               # position without advancing the cursor.
  duration: { base, dots, triplet }
                               # TEF-semantic duration (v0.26 amendment,
                               # P1.1 decision + notes §6 alignment
                               # directive): base = whole-note denominator
                               # class, dots = 0..2, triplet = flag.
                               # SUPERSEDES the earlier flat "number of
                               # whole-note divisions" wording — the
                               # structured form is what round-trips
                               # dots/triplets losslessly
                               # (src/core/model/duration.ts; the TEF
                               # 5-bit class enum is a codec-boundary
                               # concern, P2.6/P2.7).
  tie?: { starts, stops }      # v0.26: P1 modeling decision pending P2.6
                               # confirmation — TEF encodes tie flags in
                               # the component record's b1/b2 bytes
                               # (notes §10); exact bit semantics are
                               # confirmed at P2.6, the model keeps both
                               # flags so import/export round-trips
                               # without loss (FR-3.4.2).
                               # P5.9 (06 §P5.9): a tie joins SAME-PITCH
                               # SAME-STRING notes (two notes, a tie glyph
                               # between — never a duration merge; the
                               # renderer pairs same-string same-fret only,
                               # ties.ts). Playback decision (recorded):
                               # the tied second note is NOT re-struck —
                               # the timeline suppresses its attack and
                               # the starting voice's ring continues
                               # (TablEdit/standard practice).
  effect?: { type: Bend | Slide | Hammer | TremoloBar | Tremolo |
            Ghost | Dead | LetRing | Slap | Tap | Staccato | ...,
            value }
                               # P5.9 (06 §P5.9) vocabulary pass: the
                               # union grew 'tremolo' (picking
                               # tremolo — TEF effect2 code 5
                               # TremUpOrDown; distinct from the
                               # whammy 'tremolo-bar', effect1 code 11).
                               # The rest of the P5.9 set (ghost-note,
                               # dead-note, let-ring, slap, tap,
                               # staccato) already joined the union at
                               # P2.6/P3.2 — the pass gave them menu
                               # entry + renderer glyphs. Tied notes are
                               # NOT an effect (the `tie` field above).
                               # One effect per note (v1 representation —
                               # TEF's extra effect slots ride the
                               # extras bag on import). The TEF token
                               # codes referenced here are the V3
                               # (Family A) vocabulary — v2 (Family B)
                               # note components carry the data[4]
                               # GESTURE byte only: {0x01 hammer-on,
                               # 0x02 pull-off, 0x03 slide, 0x05 brush}
                               # attribute on this field (tef-format-
                               # notes §23f, 2026-12-26 owner cross-
                               # check answer); data[5] + non-gesture
                               # data[4] values ride unattributed in
                               # the extras bag (the §23 retirement
                               # stands; the old "v2 tables identical
                               # to v3" effect projection was retracted
                               # for them). Full union:
                               # src/core/model/duration.ts
                               # NOTE_EFFECT_TYPES.
  lyric?: string               # reserved — lyrics deferred to v2 (Q2)
```

Notes on fidelity:

- Note durations follow TEF/TablEdit semantics; the app's internal clock
  MUST match the format so round-trip import→export is stable for untouched
  fields (exact unit base confirmed in Phase 0). P1.1 (06) is
  gated on the unit base being pinned in `tef-format-notes.md` (P0 exit
  criterion), so the model is not built on a guessed base. **Pinned
  2026-12-20 (notes §6/§13):** the unit base is decoded (16 sixteenth-note
  positions per 4/4 measure, 32 location units per position per string);
  P1.1 implements the model as the structured `{base, dots, triplet}`
  form (v0.26 — supersedes the flat number in the Note block above) and
  keeps the TEF 5-bit class enum as a codec table, not model storage.
- Fretted string numbering: internal model is 0-based and course-ordered
  for course instruments (lower string of each course first; NOT
  pitch-monotonic — see Tuning), low→high by open pitch for non-course
  instruments (v0.26 amendment); the TEF boundary converts per TablEdit
  conventions (confirmed in Phase 0); the UI shows the top string/course
  as 1.
- String-index mapping (guitar/mandolin pinned; banjo pinned 2026-12-21,
  notes §8/§10): guitar — internal 0 = 6th string (low E) … 5 = 1st
  string (high E; tab top line; UI string 1). Mandolin — internal 0–1 =
  4th course (G) … 6–7 = 1st course (E; tab top; UI course 1),
  course-ordered (lower string of each course first). Banjo — the drone
  (5th string) renders as its own line outside course grouping
  (FR-8.2.2); its position is pinned: the drone sorts ABOVE the long
  strings by open pitch and is the LAST internal index in both the
  internal and TEF conventions (Open G: internal 4 = drone g4; the TEF
  file convention counts 0 = 1st string down, drone last — long strings
  reverse between conventions, the drone does not). The full index table
  (internal ↔ physical string ↔ UI number ↔ tab line) lives in
  `tef-format-notes.md` §8.
- Mandolin/banjo **courses**: the model stores individual strings but the
  renderer/entry UI groups them into courses; a note edit on a course note
  MAY apply to both strings of the course (user preference, default yes).
- Rests: a rest is a Note with `fret: -1`; its `string` value is ignored —
  the renderer draws a rest spanning the measure's strings/course
  (course-wide semantics apply for mandolin/banjo courses).
  **P5.9 (06 §P5.9): rests are an EXPLICIT element** — the editor gains
  an insert-rest entry (the measure menu places one at the clicked cell;
  the placement posture: a RUN of rests fills the span from the clicked
  onset to the next onset/measure end — greedy largest-first
  decomposition over whole…16th, so every integer width leaves no
  unnotated silence). **AMENDMENT (owner report — the insert-rest
  dense-song census lane): a cell inside a note's span is NO LONGER a
  refusal — it is a TRUNCATION target.** The dense-song census (the
  owner's Ban-AngelineBaker-Bas.tef track 0) found ZERO free cells —
  every cell sits inside some note's span — so the old covered-cell
  refusal left the insert-rest row dead everywhere. A covered cell now
  truncates the covering note RUN (all chord members sharing its onset)
  at the clicked onset and inserts the rest at the clicked cell (ONE
  undoable command; a non-representable truncation width leaves a bare
  hole — owner rule: holes render bare, never auto-rests). See 05
  FR-4.5 for the full amendment. A rest is a notated element WITH a
  duration: layout/measure
  capacity counts it like a
  note, playback is SILENT for it (no synth voice — the timeline skips
  rests), and TEF carries it losslessly (the v3 vocabulary has a native
  rest component — type 0x33, decoded to `fret: -1`, re-emitted by the
  serializer; the v2 vocabulary has NO rest construct — v2 files simply
  carry no rests).
- ~~Transpose operates on fretted instruments as tuning-aware semitone
  shifts (string/fret mapping per 02 instrument registry).~~ — **withdrawn
  in 05 v0.27 (FR-3.3.3):** no transpose in the product; tab is
  positional. No transpose-specific storage exists or is needed.
- Notation attributes are song-wide and live at the document level
  (v0.25 decision): time-signature and key-signature changes are
  measure-anchored change events in `TabDocument.timeSignatures` /
  `TabDocument.keySignatures`, applying to all tracks (FR-3.1.2 sets
  them per song; mid-song changes land in P3.4, 06). The effective
  per-measure value is computed by the layout engine (P1.4) for
  rendering — never stored per measure (the former
  `Measure.attributes` pair is removed). One source of truth keeps undo
  (UR-1..2), whole-document outbox snapshots (Q6), and RT-2 deep-equal
  (04) from desyncing two copies of the same fact. Where TablEdit
  itself stores these (per-measure attribute records vs. header lists)
  is a P0.2 decode item; the TEF codec converts at the boundary
  either way.

## Storage: server-authoritative, IndexedDB as cache + outbox

The **server (LAMP backend, 02 §Backend) is the system of record** for
accounts and songs. IndexedDB is the device's offline cache and change
queue — never the authority.

```
 IndexedDB: "stringtab"          # product name decided (01 Q3,
                               # resolved v0.15); ships with local
                               # persistence in P1.8
   meta            # key/value: schemaVersion, session marker,
                   # last-sync markers (per device)
   session         # UI state only (account id, email, remember-me flag);
                   # auth is via httpOnly cookie (02 §Backend) — no token
                   # stored client-side. The remember-me flag is UI state
                   # only: actual session lifetime lives in the
                   # server-side session record (02 §Backend)
   songs           # keyPath: id (song uuid); indexes: accountId, title,
                   # updatedAt. Cached song documents — account scoping is
                   # by the accountId index, NOT per-account store names
                   # (02's diagram "account-scoped" = this scoping);
                   # SR-2's transaction spans `songs` + `outbox`
   outbox          # autoIncrement keyPath = the drain order (SY-1);
                   # entry: {songId, op: create|update|delete,
                   #   payload: whole-document snapshot (Q6 resolved;
                   #   `delete` ops carry no payload — the server
                   #   tombstones by `songId`), createdAt}
```

Rules:

- SR-1: All song access goes through `SongRepository` (interface) with two
  implementations: `RemoteRepository` (API, primary) and `LocalCache`
  (IndexedDB). The app layer reads/writes via a `SyncingRepository` that
  composes them (local-first write, async push). No IndexedDB or fetch calls
  outside `src/app/storage/`.
- SR-2: Every local write is transactional: update cached song + append
  outbox entry in ONE IndexedDB transaction; crash mid-write MUST NOT leave
  a cached edit without its outbox entry (or vice versa). Per 02 §Sync
  model / NFR-6, each outbox entry is additionally mirrored to a small
  localStorage record for eviction/crash recovery: the IDB entry remains
  authoritative; localStorage is only a boot-time recovery source (restore
  entries missing from IDB; mirrors purged as entries drain). Mirror
  writes are best-effort (02 §Sync model): on `QuotaExceededError` the IDB
  write proceeds and the UI degrades to IDB-only durability with a
  warning — the mirror never blocks an edit.
- SR-3: Auto-save: editor persists to the local cache at most every 2s
  (debounced) and on unload/beforeunload + `visibilitychange` (mobile-safe).
  Outbox drain runs on the `online` event, app focus (= resume-from-
  background), and a periodic tick. Trigger set pinned (P2.4):
  "app focus" is implemented as BOTH the `focus` event AND
  `visibilitychange` back to visible (iOS backgrounding does not fire
  focus reliably), and the tick is 30 s (judgment call — the spec names
  no number; 30 s bounds worst-case staleness without hammering the API
  on a static library). The single-flight drain coalesces trigger
  storms (`drainTriggers.test.ts` pins the wiring).
  AMENDMENT (P4 mockup pass): a MANUAL drain trigger joins the
  automatic set — the library appbar's "Sync now" button calls the
  repository's `requestSync` directly (`libraryStore.syncNow`). It is
  a user-initiated convenience running the SAME single-flight drain +
  pull as the automatic triggers; the automatic trigger list above is
  unchanged (a drain trigger is not a save button — edits still commit
  via the debounce/hook path; 05 FR-12.2.2's no-manual-save posture is
  unaffected). `requestSync` also has non-trigger callers that predate
  the amendment (boot sync, sign-in sync) — see the drainTriggers.ts
  module doc.
- SR-4: Cache schema migrations: `meta.schemaVersion` gates idempotent
  migration functions (`migrations/vN.ts`); the cache is disposable — a
  corrupted cache can always be re-fetched from the server (except
  un-drained outbox entries, which MUST survive migrations or be surfaced
  to the user). Distinct from the NFR-6 (02) residual risk of _total_
  store loss under iOS eviction, which migrations cannot mitigate.
- SR-5: Logout clears the session and (by default) the account cache after
  confirming the outbox is empty; login re-fetches. If the outbox is NOT
  empty at logout time (e.g. offline), logout is blocked until the outbox
  drains, unless the user explicitly confirms discarding unsynced local
  changes (confirmation copy names the pending count; the localStorage
  outbox mirror is purged with it). Account deletion is a server-side
  operation (deletes user + songs, cascade-removes the user's shares in
  both directions, and frees the username for reuse — the "permanent"
  rule covers active accounts, FR-1.1.1a) followed by local cache purge,
  behind explicit confirmation.

Device-local fidelity residual (P2.8, reported): the TEF import
fidelity store (the extras bag + the header text fields that have no
Song model home — comments/notes/url/copyright/lyrics) lives in
device-local IDB meta records (`tefImport:` prefix) — it does NOT ride
the sync protocol (the server stores title/slug/artist/album/document).
A song imported on device A exports with full fidelity on A; on device
B (pulled from the server) only the document + Song fields round-trip.
Cross-device fidelity would need a server column — a later milestone
(docs/library.md). Orphan records are swept (library loads +
sign-out/account-delete) so the SR-5 privacy promise stays honest.
The P3.5 viewer `.tef` endpoint is the same residual on a new
surface: it server-serializes the STORED document, and the device-
local extras never ride the server — viewer downloads carry the
canonical structures + title/author only (the import extras bag is
client-side; reported at P3.5).

## Sync rules

- SY-1: Push: outbox entries drain in order; `op: create` drains via
  `POST /api/songs` (client-generated UUID is the song id), update/delete
  via `PUT`/`DELETE /songs/{id}`; each `PUT` sends the client's known
  `version`. Server accepts and increments `version`, or returns 409 on
  mismatch. A create-op's only 409 path is a client-generated UUID
  collision — MAPPED (P2.3 review): a concurrent same-UUID create
  returns 409 `song_exists` (02 error contract), proven with real
  parallel workers (single-worker php -S serializes — staged races
  prove nothing); the SY-2 conflict UX applies to updates only.
- SY-2: Conflict (409): the song enters a `conflicted` local state; UI
  offers "keep server version" (discard local outbox for that song) or
  "overwrite server" (re-stamp the local document with the server's
  current `version` and re-PUT — 02 §Sync model; a fresh 409 re-prompts).
  No silent resolution.
- SY-3: Pull: on login and on the SR-3 drain triggers (`online` event,
  app focus / resume-from-background, periodic tick; plus the P4 manual
  "Sync now" trigger — SR-3 amendment), fetch list delta by
  `updatedAt` (per-device sync marker in `meta`; the `?since=` boundary is
  inclusive `>=` per 02 §Backend — boundary song(s) may re-deliver and the
  apply is idempotent); apply server changes to
  cache for songs not dirty in the outbox (SY-4 tombstone handling
  overrides this dirty-skip: tombstoned songs are evicted even when dirty).
- SY-4: Deletes propagate as tombstones; a tombstoned song never
  re-appears from a stale cache. Mechanism (02 §Backend): delta mode
  (`?since=`) includes tombstoned songs with `deleted_at` so clients
  evict them and drop any matching outbox entries; a PUT/DELETE that gets
  404 for a tombstoned/unknown id drops the queued op (exception: a
  quarantined `create` holds later ops — SY-7). Evicting a song
  with unsynced local edits discards those edits (the song is gone
  server-side; resurrection is forbidden) — SHOULD surface a toast
  ("X was deleted on another device; N unsynced edits discarded").
- SY-5: Offline boot: app opens with cached library; UI shows sync status
  ("N changes pending" / "syncing" / "conflict") — never a silent failure.
- SY-6: New songs: only creatable while logged in — client UUID assigned
  locally, queued in the outbox, uploaded on reconnect (no guest path).
- SY-7: Drain failure handling (complements SY-2's 409 path):
  - 401 (session expired during the offline session): pause the drain,
    prompt re-login; the outbox is preserved untouched.
  - Permanent 4xx (the op can never succeed — e.g. `song_limit_reached`,
    `document_too_large`): quarantine the op so the in-order queue keeps
    flowing, and surface it in the sync-status UI (SY-5) naming the song;
    the user discards it explicitly (confirmation names the song) or
    resolves the cause (e.g. frees library space) and re-queues it —
    re-queuing a `create` re-snapshots the song's current cache state
    (edits survive). While a song's `create` op is quarantined, its
    later ops are held, not dropped (their 404 comes from the quarantine,
    not a tombstone); discarding the quarantined create drops the held
    ops behind explicit confirmation (names the song + op count). The
    plain SY-4 404-drop rule covers all other cases.
  - 5xx / network error: retry on the next drain trigger (SR-3); the
    existing pending/syncing indicator (SY-5) covers the user view.

## Backup / restore format

- Account export = a single `.json` (versioned envelope: `{format:
"stringtab-backup", version: 1, account, songs: TabDocument[]}`)
  — distinct from `.tef` (which is per-song). Pinned in v0.15 (01 Q3
  resolved). The `account` field holds provenance metadata only —
  `{username, displayName, email, exportedAt}` — and restore ignores it
  for identity: imported songs always become the current account's songs
  (FR-1.2.4). Restoring a backup whose `account.username` differs from
  the current username is allowed (e.g. after moving accounts):
  ownership follows the current account (SR-5 — usernames are permanent;
  nothing is rewritten), previously shared URLs for the imported songs
  are NOT rewritten or recreated (grants live server-side — a fresh
  grant is needed), and slug collisions follow the FR-1.2.2 auto-suffix
  rule. Serves as the user-owned escape hatch alongside `.tef`
  export; the server copy remains the convenience path.
- Import of a backup file merges or replaces (user chooses), with title
  collision handling (`Song title (imported)`) and slug handling per the
  FR-1.2.2 duplicate rule (auto-derived from title; `-2`, `-3`, …
  auto-suffix on `slug_taken`); imported songs sync to the server like
  any other. Replace semantics pinned (P2.9 review): replace wipes the
  target library FIRST (every current song deleted, their outbox entries
  dropped) so the collision set starts EMPTY — "the library becomes
  exactly the backup" (e2e-proven); the working-song decision moves
  AFTER the imports (replace hydrates the FIRST imported song; an empty
  backup falls through to the delete-swap posture — never an extra
  minted "Untitled song" onto the sync feed); the stacking guard never
  double-suffixes a raw suffixed title. Envelope shape confirmed as
  implemented: `{format: "stringtab-backup", version: 1, account, songs}`
  serialized with stable key order; restore bounds pinned
  (MAX_BACKUP_FILE_BYTES ~50 MB checked before the read,
  MAX_BACKUP_SONGS, MAX_TITLE_LENGTH at parse).

## Instrument registry

- `src/core/instruments/` holds definitions for the minimum set: **guitar,
  bass, mandolin, banjo**, each with tuning presets (pinned strings —
  05 FR-8.1.2) and rendering/encoding rules.
- Adding a new instrument MUST NOT require changes to the editor core,
  only a new registry entry (02 "Instrument abstraction").

## Undo/redo

- UR-1: Command pattern — every edit is a `Command` with `do()/undo()`.
- UR-2: Undo stack per open song, max 200 entries, coalesced for rapid
  typing (e.g., consecutive fret edits within 500ms on the same note).
- UR-3: Undo state is NOT persisted across sessions (v1).

## Dev plan

No separate stage plan: implementation is decomposed in 06 — document
model + persistence in P1.1/P1.8, sync layer in P2.3–P2.4, backend schema
in P2.1. PRs satisfy the SR/SY/UR/IR requirement IDs cited here per the 06
phase-gate process.

## Open Questions

- [x] Q1: ~~Multi-voice measures in v1~~ — **resolved in v0.8: deferred to
      v2** (post-v1 backlog, 06). v1 is single-voice per measure; layered
      melodies use multiple tracks.
- [x] Q2: ~~Chord/syllable lyric support in v1~~ — **resolved in v0.6:
      chords are v1 scope (ChordEvent + 05 F11); lyrics deferred to v2** (the
      `lyric` field stays reserved in the model).
- [x] Q3: ~~Piano document-model representation~~ — **withdrawn in v0.11:
      piano removed from scope** (01). The grand-staff/two-Voice design is
      preserved here as the reference if piano is ever revisited: grand staff
      via two Voices per measure (treble/bass) within the existing `Voice[]`
      structure; no new top-level fields (v0.10 resolution).
- [x] Q4: ~~Course-wide editing default~~ — **resolved in v0.10: default
      on** (a course-note edit applies to both strings); confirmed via the
      P3.6 touch/UX prototype.
- [x] Q5: ~~Cache policy~~ — **resolved in v0.10: cache all of a user's
      songs** (typical libraries are small), with an LRU eviction cap (~50 MB).
      **Amended round 13 (C5):** the cap stays policy-only storage hygiene in
      v1 (no user-visible UI); the explicit "offline available" pin option is
      deferred to the post-v1 backlog (06).
- [x] Q6: ~~Outbox granularity~~ — **resolved in v0.10: whole-document
      snapshots** (op + payload per entry); revisit only if conflict rates
      hurt UX.
