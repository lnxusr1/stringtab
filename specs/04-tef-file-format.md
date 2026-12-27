---
status: active
description: The .tef (TablEdit) file format — observed dialect families, import/export requirements, and round-trip test strategy.
---

# 04 — TEF File Format (`.tef`)

Doc revision: v0.20

`.tef` (TablEdit File) is the native song format of **TablEdit**
(tabledit.com), the long-standing multi-instrument tab editor. Since we
target TablEdit-level functionality (see 01), `.tef` is our primary
interchange format: load TablEdit files, produce TablEdit-compatible files.

> **Phase 0 analysis is under way (P0.2).** The owner delivered an
> initial 12-file corpus (Dec 2026), since extended to 20 `.tef` files;
> findings so far are in
> [`fixtures/tef-samples/ANALYSIS.md`](fixtures/tef-samples/ANALYSIS.md).
> Two dialect families have been observed. Items below marked **[observed]**
> are byte-verified; the rest remains hypothesis until the probe work lands.
> The probe (`tools/tef-probe/probe.py`, outputs under
> `fixtures/tef-samples/probe-output/`) and the deep-dive notes
> (`specs/tef-format-notes.md` — pins + open gates) now exist; whole-file
> magic scan of Family B found zero `tbed`/`debt` hits (notes §1).

## Format summary (observed — supersedes earlier text-format assumption)

`.tef` is a **hybrid binary format**, not line-based text and not XML:

- **Family A ("tbed" magic):** 56-byte binary preamble, then `tbed` magic
  (byte-flipped `debt` in some files — possible version/endianness flag),
  then NUL-terminated text fields (title, author, comments), per-track
  blocks with instrument names (multi-track confirmed in the wild), and
  encoded score data that appears character-packed (mostly printable).
  TablEdit print-layout macros (`Page &p / &n`, `&c&2&t …`) appear near
  the end. **[observed]**
- **Family B (text fields at offset 0):** NUL-terminated title, then a
  prose region carrying author/source and instrument/tuning/key/capo
  information, NUL padding, then binary records resembling Family A's
  content region. The field ORDER is NOT byte-confirmed: the
  2026-12-20 byte-check addendum in ANALYSIS.md found title → author →
  key/tuning prose in `tab-dooley` (with `\r\n` inside the third field)
  — the earlier "title → instrument/tuning line → author/source"
  description needs byte-level confirmation in P0.2a. Writer attribution
  (TablEdit version vs tunefox) is an open item.
  **[partially observed — field order unconfirmed / hypothesis on origin]**
- Multi-instrument awareness is confirmed: track blocks name their
  instrument; tunings/capo/keys appear in readable text fields.
- Note/duration/effect/chord decoding is the main reverse-engineering task
  (P0.2a–e; the effects/techniques catalog is P0.2h); the printable-run
  encoding in Family A is the best starting point. **[hypothesis]**

Key semantics to pin down during Phase 0 verification:

| Item                    | Expected                                                   | Risk                                                                                                                                   |
| ----------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Header/version dialects | multiple TablEdit versions in the wild                     | High — catalog each seen                                                                                                               |
| Instrument definitions  | tuning lists per instrument; mandolin courses; banjo drone | High                                                                                                                                   |
| Note/duration encoding  | character- or field-based per measure                      | High — core of parser                                                                                                                  |
| Effects/techniques      | bends, slides, hammer-ons etc. encoded inline              | High — catalog all seen                                                                                                                |
| Piano representation    | keyboard-style note encoding                               | Low — piano out of scope (v0.11); only instrument-name recognition is needed, to preserve piano tracks whole via the extras bag (IR-2) |
| Lyrics/chords           | present in some files                                      | Medium                                                                                                                                 |
| Character encoding      | verify (likely ASCII/Latin-1 era + UTF-8 variants)         | Medium                                                                                                                                 |

## Secondary formats (optional, not v1)

- TuxGuitar/Guitar Pro (`.gp*`, `.gpx`) and PowerTab (`.ptb`) import is a
  possible later milestone (P4 candidate) — TuxGuitar can also round-trip
  `.tef`, which would give us a free verification oracle: our export →
  TuxGuitar → compare with our import. **[Unverified — P0.2g confirms
  both tools' `.tef` import support; if TuxGuitar cannot import `.tef`,
  this oracle claim is struck/amended (06).]**

## Import requirements

- IR-1: Parser MUST be tolerant: unrecognized records/fields are preserved in
  an "opaque extras" bag and re-emitted on export (round-trip fidelity for
  features we don't render yet).
- IR-2: Unsupported-but-recognized constructs (e.g., instruments beyond the
  v1 set) are preserved in the extras bag, not dropped. (Piano tracks in
  imported files fall under this rule: preserved, not rendered — piano
  removed from scope in v0.11.)
- IR-3: Malformed/truncated files → user-facing error naming the offending
  byte offset, plus a best-effort region (track or measure block) when the
  decode has reached that far — the region is shown as **error diagnostics
  only**, never offered or imported as a partial song; never a silent
  partial import.
- IR-4: Import never mutates the source file; the in-memory document is the
  working copy.
- IR-5: Encoding handling: detect/normalize character encoding on import;
  always write UTF-8 on export (unless fidelity testing demands otherwise).

## Export requirements

- ER-1: Output MUST open in TablEdit without repair prompts (manual
  checklist per release, RT-3). TablEdit version targeted is decided in
  Phase 0 based on the sample corpus and TablEdit docs.
- ER-2: Deterministic output: same document + same serializer version →
  byte-identical file (stable record ordering, normalized byte output).
  Determinism does NOT mean byte-identical to what TablEdit would write;
  where ER-1 (opens in TablEdit without repair prompts) and ER-2 conflict,
  ER-1 wins and the conflict is documented in `tef-format-notes.md`.
- ER-3: Export writes only what the UI supports **plus** the extras bag from
  import (IR-1); a song created fresh in our app exports clean TEF.
- ER-4: Export filename defaults to `<song title>.tef`, sanitized for
  filesystem safety.

## Round-trip test strategy

- RT-1: Golden-file suite in `tests/core/tef/fixtures/`: for each sample,
  `import → export → compare normalized` must be stable (idempotent after
  first pass).
- RT-2: Property-style tests (fast-check — 02 Additional dependencies):
  random small documents (per instrument type) → export → re-import →
  deep-equal to the original document model.
- RT-3: Manual checklist per release: open export in TablEdit (**owner has
  TablEdit — confirmed v0.10; primary oracle**), plus load our `.tef` in
  tunefox and TuxGuitar as secondary verification readers (unverified —
  P0.2g; a tool that cannot import `.tef` loses this role, see
  §Secondary formats).

## AMENDMENT (owner request, comments/copyright lane)

Owner request (verbatim): "and I think there should be comments and
perhaps copyright as well." + the reference note (verbatim):
"BAN-AngelineBaker-Bas.tef has comments, artist, and title in the TEF
file source for reference". The fixture probe pins the header shape
(`specs/fixtures/tef-samples/probe-output/Ban-AngelineBaker-Bas.txt`):
the Family B file carries three NUL-terminated header fields — title
"Angeline The Baker", comments "Basic Banjo,Key of D, Drop C Tuning-
Capo 2", artist "[third-party arranger]" (no copyright field in the file).
The lane graduated the header's comments/copyright fields from the
device-local import sidecar to the SONG RECORD (03 `Song` + the app's
record shapes): synced, backed up, editable in the settings dialog.

### Header field ↔ record mapping (pinned)

- **Family A (v3)**: the serializer's metadata strings map both ways —
  `author` ↔ Song.artist (the pre-existing import mapping),
  `comments` ↔ Song.comments and `copyright` ↔ Song.copyright (this
  lane; both fields were already carried by the serializer/family —
  the mapping is new, the wire format is not). `notes`/`url`/`lyrics`
  have NO record home and stay sidecar-only (below).
- **Family B (v2)**: the info block's three NUL-terminated strings
  decode as **title / comments / author** — THE OWNER-REFERENCE
  RULING: the reference fixture carries the performance prose in field
  2 and the artist name in field 3. The corpus is NOT consistent
  across writers (tab-dooley's field 2 carries artist names, Are You
  Washed's carries the tuning line — no single mapping fits every
  file); the parser commits to the owner-reference mapping (the fields
  the owner named are the fields the lane graduates) and the other
  files' field semantics stay best-effort (honest limitation).
  SUPERSEDES: the pre-lane hypothesis (field 2 = author, from the
  tab-dooley reading) — the v2-golden capo-prose pin moved from
  author to comments with the ruling; the Family B goldens + the
  ER-1 family-b artifact regenerated (author/comments-swaps-only diff;
  ER1-CHECKLIST.md records the owner re-open).
- The core `buildExportBundle` (the legacy Song-pinned convenience —
  unused by the app; `tefExport.ts` owns the UI path) deliberately did
  NOT gain the mapping (the zero-change preference; recorded so the
  divergence is known, not found).

### Export precedence ruling (pinned)

Import writes the header's comments/copyright onto the RECORD (not
just the sidecar). Export precedence: **the record value WINS; the
legacy sidecar (tefImportMeta) speaks ONLY when the record carries no
value (null/absent)** — sidecar-only imports (songs imported before
the lane) keep their header-text fidelity forever, and after ANY edit
the record wins. Legacy songs are NOT migrated on read (the record
keeps its absent field until a write touches it). The ruling's honest
cost (recorded): clearing a legacy song's comments re-exposes the
sidecar value on export until the record takes a value — fidelity
over a silent clear, the no-migration ruling's consequence.
FOOTNOTE (review round 53ab24a): the settings dialog PREFILLS from
the RECORD only, while export reads record + sidecar fallback — so a
legacy sidecar-only song shows an EMPTY Comments field yet exports
the old value until an edit lands. Recorded, harmless (any edit
overrides), and the reason the prefill and the export read different
sources is the no-migration-on-read discipline.

### Sidecar scope (narrowed)

The import meta (IDB `tefImport:` records) keeps **notes/url/lyrics/
extras ONLY** — comments/copyright graduated to the record; the
sidecar's comments/copyright fields remain on the type for LEGACY
records (the export fallback above reads them; new imports never
write them). The device-local limitation stands for the narrowed
scope: notes/url/lyrics/extras still do not ride the sync protocol
(cross-device fidelity for THOSE is a later milestone — the comments/
copyright exception shipped with this lane).

## Open Questions

- [x] Q1: ~~Which dialect(s) to target?~~ — **resolved in v0.12 (synced
      with 01 Q1):** import both observed families; export target = Family A
      ("tbed"). Exact variant pinned in `tef-format-notes.md` after P0.2b,
      before P2.7; empirical confirmation (decode + TablEdit cross-check) is
      gated execution work, and 01 is amended if the decode contradicts the
      choice.
- [x] Q2: ~~Family B writer attribution~~ — **resolved in v0.12 by
      de-gating:** import MUST tolerate both families regardless of
      attribution (IR-1/IR-2), so attribution cannot block parser design. It
      remains a P0.2d research outcome (owner reference exports are a
      nice-to-have input) affecting only the ordering of tolerance test
      cases, not the design.
- [x] Q3: ~~Piano `.tef` writer in v1~~ — **withdrawn in v0.11: piano
      removed from scope** (01). Imported piano tracks are preserved via the
      extras bag (IR-2), not rendered.
- [x] Q4: ~~How are chords/chord objects encoded?~~ — **resolved in v0.12
      (plan pinned; decode is gated execution work):** chord encoding is
      cataloged and decoded in P0.2e from the approved candidates
      (`The World Is Waiting` — "Chord Diagrams for 1st Guitar
      (ms. 1-38)"; cross-checked against `tab-dooley` chord names and the
      Family A `(G D)` / `C C F C` strings). Until decoded, unrecognized chord
      objects ride in the extras bag (IR-1), so chords never cause data loss;
      the `ChordEvent` model (03) stays abstract until the decode lands,
      before P3.3.
- [x] Q5: ~~Corpus gap~~ — **resolved in v0.11: CLOSED.** All four v1
      instruments have ≥2 samples (bass batch added 2026-12: Arkansas
      Traveler, Nobody Knows You, Out Of Nowhere, The World Is Waiting,
      wildwoodflower). Piano no longer needed (removed from scope, 01).
