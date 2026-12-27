# TEF Sample Corpus — Analysis (Phase 0, Spike B — in progress)

Started: 2026-12-20. Samples provided by project owner in this folder.
This file is the living record of what the corpus tells us about the `.tef`
format. Findings marked **[observed]** are byte-verified; **[hypothesis]**
items need further work before the parser is designed.

## Inventory (20 files, all `.tef`)

> Directory state note (2026-12-21): the table below is the original
> 20-file owner corpus. The directory additionally holds the 4
> owner-authored gt fixtures (`gt-banjo`, `gt-guitar`, `gt-guitar-capo`,
> `gt-stringmap` — decoded in `specs/tef-format-notes.md` §10) and the
> `synthetic/` subdirectory (P2.6 technique fixtures — notes §15a). The
> corpus sweep test pins all 26 files.

| File                                           | Family | Looks like                               | Notes                                                                                                                                                              |
| ---------------------------------------------- | ------ | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Are You Washed In The Blood Beginner Banjo.tef | B      | text fields at offset 0                  | tuning `gDGBD`; arr. [redacted]                                                                                                                                  |
| Ban-AmazingGrace.tef                           | B      | text fields at offset 0                  | "Banjo, Tuning: Open G gDGBD"; [redacted]; **banjo + guitar tracks**                                                                                          |
| Ban-AngelineBaker-Bas.tef                      | B      | text fields at offset 0                  | "Basic Banjo, Key of D, Drop C Tuning - Capo 2"; **"Banjo Solo" + "Guitar Rhythm" tracks**                                                                         |
| Ban-BattleHymnRepublic-Mel.tef                 | B      | text fields at offset 0                  | "Intermediate Banjo, Key of C, G Tuning"; **"Banjo Open G" + "Guitar Rhythm" tracks**                                                                              |
| Ban-LeaningEverlastingArmsBU.tef               | B      | text fields at offset 0                  | "Banjo Backup, Key of G"                                                                                                                                           |
| Man-NoPowerInTheWater.tef                      | B      | text fields at offset 0                  | **Mandolin solo**, "Key of B flat" in the instrument line; owner-added 2026-12                                                                                     |
| WhenTheRoll.tef                                | A      | `tbed` @ offset 56                       | **4 tracks: Banjo Solo ("in GDAE"), Mandolin Solo, Guitar Solo, Rhythm Guitar**; section markers with keys ("Verse- G", "Chorus- G"); owner-added 2026-12          |
| Arkansas Traveler.tef                          | B      | text fields at offset 0                  | **banjo (open G) + Guitar + Bass** tracks; section markers (Verse/Chorus/Part A/Part A Variation/Part B); owner-added                                              |
| Nobody Knows You.tef                           | B      | text fields at offset 0                  | **Acoustic Guitar + Acoustic Bass**; multi-KB arranger notes field; encoded chord-like data near header; owner-added                                               |
| Out Of Nowhere.tef                             | B      | text fields at offset 0                  | **Guitar Standard + Bass** (+ guitar variant track); very long arranger notes (key/transposition history); owner-added                                             |
| The World Is Waiting.tef                       | B      | text fields at offset 0                  | largest file (37 KB): **Electric Guitar, 5-String Banjo, Banjo Chords, Acoustic Guitar, Bass**; "Chord Diagrams for 1st Guitar (ms. 1-38)" references; owner-added |
| wildwoodflower.tef                             | B      | text fields at offset 0                  | **Banjo + Acoustic Guitar + Acoustic Bass**; owner-added                                                                                                           |
| Blackberry Blossom-1.tef                       | A      | `tbed` magic @ offset 56                 | arranged/tabledited by [redacted]; chord strings `(G D)` visible                                                                                                |
| Desperado.tef                                  | A      | `tbed5` @ offset 56                      | [redacted]; tabbed by [redacted]                                                                                                                      |
| Glory To His Name - C Position .tef            | A      | `debt` @ offset 56 (byte order flipped?) | [redacted]; chord strings `C C F C`                                                                                                                             |
| leaning_on_the_everlasting_arms.tef            | A      | `tbed` @ offset 56                       | "Banjo Open G"; alternate melody                                                                                                                                   |
| mountain_music.tef                             | A      | `tbed'` @ offset 56                      | [redacted]                                                                                                                                                         |
| There Is Power In The Blood Beginner Banjo.tef | A      | `debt0` @ offset 56                      | tuning `gDGBD`; "Key Of G"; has "Chorus Solo" section marker                                                                                                       |
| unclouded_day.tef                              | A      | `tbed` @ offset 56                       | **3 tracks**: "Banjo Open G", "Banjo (Alt)", "Banjo (Melody)" (all banjo variants)                                                                                 |
| tab-dooley-17278-3949181452012.tef             | B      | text fields at offset 0                  | **4 instruments: banjo (gDGBD) + bass + guitar + mandolin**; section markers (verse:/chorus:/part B/C); chord names (G/C/D chord); added by owner 2026-12          |

## Two dialect families **[observed]**

**Family A — "tbed" magic (8 files).** First 56 bytes are a binary preamble
(varies per file: e.g. `00 00 05 03 a1 00 6e 00 …` vs `08 00 03 03 b1 00 78 00`).
At offset 56 sits the magic `tbed` — except "There Is Power…" and "Glory To
His Name", where it appears byte-flipped as `debt` **[hypothesis: version or
endianness flag differs; the byte immediately after the magic varies too:
`5`, `'`, `0` — possibly a format-version digit]**. After the magic:
NUL-terminated text fields (title, author, arranger, comments), then
per-track blocks carrying instrument names (unclouded_day proves
multi-track: "Banjo Open G" / "Banjo (Alt)" / "Banjo (Melody)"), then
encoded score data that is _mostly_ printable — e.g.
`001001110000=1W1:>899<>7F001P042S@//2100000000001:05/411101` — plus
TablEdit print-layout macros (`Page &p / &n`, `&c&2&t &c&6&s &r&3&m`,
`&r&3&t - &3&s`) **[hypothesis: the printable-looking runs are the actual
note encoding, a custom character-packed scheme, not compression]**.

**Family B — text fields at offset 0 (12 files).** No magic observed at
offset 0 (whole-file magic search not yet run — open item). Structure:
NUL-terminated title, instrument/tuning description line (often prose, e.g.
"Basic Banjo,Key of D, Drop C Tuning- Capo 2"), author/source line, then a
NUL padding run, then binary records with `\001`/`\003` markers resembling
Family A's content region. Sources look like lesson-pack authors [names redacted] and may originate from a different TablEdit version or tunefox —
**[hypothesis, unconfirmed]**.

## Multi-instrument content (confirmed)

Owner hint verified by scan — several files carry multiple instruments:

- **tab-dooley**: banjo (gDGBD tuning line) + **bass** + **guitar** +
  **mandolin**.
- **Bass files (owner-added batch):** Arkansas Traveler (banjo+guitar+
  bass), Nobody Knows You (acoustic guitar+acoustic bass), Out Of Nowhere
  (guitar+bass trio), The World Is Waiting (5 tracks incl. bass),
  wildwoodflower (banjo+guitar+acoustic bass).
- **WhenTheRoll**: 4 tracks — Banjo Solo, Mandolin Solo, Guitar Solo,
  Rhythm Guitar (Family A); tuning stored as readable text (`in GDAE`);
  section markers carry keys (`Verse- G`).
- **Ban-AngelineBaker-Bas** / **Ban-BattleHymnRepublic-Mel** / **Ban-AmazingGrace**:
  banjo + guitar-rhythm track pairs.
- **unclouded_day**: 3 tracks, but all banjo variants (Open G / Alt /
  Melody) — multi-track, single instrument family.

Structural observations:

- In Family B, track instrument names appear as readable strings embedded
  at/after the encoded-content region (e.g. a name concatenated directly
  after a data run — `...DDDDDDguitar` — plus standalone `bass`,
  `mandolin` strings). **[hypothesis: track records carry their instrument
  name inline; exact record layout is a P0.2 decode task.]**
- Keys appear in multiple places: Family B instrument lines ("Key of B
  flat"), Family B tuning prose ("Key of D, Drop C Tuning"), and Family A
  section markers ("Verse- G"). Tunings likewise: `gDGBD` strings and
  Family A's `in GDAE` text. **[hypothesis: key/tempo live in structured
  fields we haven't located yet — P0.2 decode task.]**

New findings from the owner-added bass batch (2026-12):

- **Instrument names are free text, not enums:** "Bass", "Acoustic Bass",
  "Guitar", "Acoustic Guitar", "Electric Guitar", "Guitar Standard",
  "5-String Banjo", "Rhythm Guitar". Names sometimes embed hints
  ("5-String", "Standard"). Parser implication: registry mapping from
  name → instrument definition, with a generic fallback for unknown
  names; do not assume a closed vocabulary.
- **Long free-text comment fields:** the [redacted] files carry
  multi-paragraph arranger notes (multi-KB) in the header region. Parser
  must not assume short NUL-terminated fields; length bounds/encoding
  need characterization in P0.2.
- **Chord diagrams as first-class objects:** "Chord Diagrams for 1st
  Guitar (ms. 1 - 38)" (The World Is Waiting) — chord diagrams carry
  measure-range references. Direct evidence for F11 (chords) and for how
  diagrams attach to measures.
- **Section-marker vocabulary observed:** Verse, Chorus, Part A, Part A
  Variation, Part B (Arkansas Traveler) — richer than previously seen.
- Encoded chord-like data near headers (Nobody Knows You: `CF A@`,
  `CD A`` runs) — feeds 04 Q4 chord-encoding work.
- tab-dooley also stores **section markers** (`verse:`, `chorus:`,
  `part B`, `part C`) and **chord names** (`G chord`, `C chord`,
  `D chord`) as readable text — direct evidence for the v1 chords feature
  (05 F11) and future section handling; catalog these strings across all
  Family B files (feeds 04 Q4).

## What this means for the specs

1. **`.tef` is a hybrid binary format, not line-based text** — spec 04's
   earlier assumption is corrected. Parser must handle both families.
2. Note/duration/effect decoding is the main reverse-engineering task
   (Phase 0). The printable-run encoding in Family A is the best starting
   point (self-describing-looking).
3. Multi-track **and** multi-instrument songs are confirmed in the wild
   (tab-dooley: 4 different instruments; unclouded_day: 3 banjo tracks).
4. Tunings/capo/keys appear in human-readable text fields — useful for both
   parsing and UI hints. Section markers and chord names are readable too.
5. Chord strings like `(G D)` / `C C F C` appear near track data — feeds
   the v1 chords feature (05 F11); encoding TBD.

## Corpus coverage (P0.3 status — COMPLETE for the v1 instrument set)

- **banjo:** many samples ✓
- **guitar:** many samples (dooley, WhenTheRoll, Ban-* pairs, Arkansas
  Traveler, Nobody Knows You, Out Of Nowhere, World Is Waiting,
  wildwoodflower) ✓
- **mandolin:** dooley + Man-NoPower (solo) + WhenTheRoll ✓
- **bass:** dooley + 5 owner-added files (incl. "Acoustic Bass" variant)
  ✓
- **piano:** no longer needed — removed from scope (v0.11, 01).

All four v1 instruments now have ≥2 samples. P0.3 can be marked done.

## Open items / next steps

- [x] Whole-file magic scan of Family B files (`tbed`/`debt` anywhere?) —
      **done (P0.2c):** all 12 files scanned via probe; zero hits anywhere.
- [x] Build a probe script (`tools/tef-probe/`) that dumps field layout for
      both families; run on every corpus file; commit output — **done
      (P0.2a):** outputs under `probe-output/` + `SUMMARY.txt`.
- [ ] Decode one full Family A file measure-by-measure against its audible
      content (pick a simple one, e.g. mountain_music.tef) — **CLOSED
      2026-12-20:** structural pass done via the reference parser
      (mountain_music = 24m 4/4, "Banjo Open G", 64 notes, bpm 110,
      effects incl. PullOff, dotted quarters) AND owner audible/visual
      verification passed — all five decode points confirmed in
      TablEdit (see `specs/tef-format-notes.md` §13).
- [x] Decode **tab-dooley** (Family B, 4 instruments) and **WhenTheRoll**
      (Family A, 4 tracks) as the primary multi-track/multi-instrument
      targets — **CLOSED (P2.6):** both decode note-for-note against the
      reference oracle (tab-dooley 4 tracks/967 notes incl. the empty-name
      banjo track + the GDAE "mandolin" track; WhenTheRoll 4 tracks/1063
      notes with the multi-track location split — subject to the §15f
      oracle-parity correction: 22 of WhenTheRoll's notes are
      measure-boundary cases the normalization moves). Audible spot-check
      by ear remains the owner's optional follow-up.
- [x] Determine what the 56-byte Family A preamble contains (lengths?
      flags? version?) — **RESOLVED AS FAR AS POSSIBLE (P2.6, notes §15d):**
      the @64 LE32 table is the section-offset table (not a track/offset
      table); version@3, BPM@6-7, chorus/reverb@8-11, the `01 03` marker@28
      and the zero block@16-23 are pinned; the remaining varying bytes
      (0-2, 4-5, 12-15, 24-27, 30-55) are inert for decode and preserved
      losslessly in the `v3-preamble` extras entry. Owner TablEdit
      cross-check is the only pin path; deferred (non-blocking).
- [ ] Identify writer versions behind each family (TablEdit version?
      tunefox?) — **P2.6 corpus-scan status recorded (notes §15e):** the
      debt writer's distinguishing output feature is component type 0x3e
      (215 instances in "There Is Power"; the reference reader rejects
      that type; our parser extras-bags it). Attribution itself stays
      open — owner reference exports remain the nice-to-have input.
      Non-blocking per 04 Q2.
- [x] **P0.2 residual closures (P2.6 round, 2026-12-21):**
  - Synthetic technique fixtures authored for every FR-4.x effect
    with zero corpus instances (effect1 Vibrato/Tremolo/Tap/Roll/
    NaturalHarmonic/ArtificialHarmonic) — `synthetic/` subdir +
    generator `tools/tef-fixtures/build-synthetic.mjs` (notes §15a).
  - v2 effect1 "high bit" caveat DECIDED: exact population measured
    (it is bits ≥ 4, not bit 7 — see the table in notes §15b);
    unknown → extras bag, never attributed.
  - Family A preamble residual recorded + why deferred (notes §15d).
  - P0.2d writer attribution: left open (non-blocking), corpus-scan
    status recorded (notes §15e).
- [x] **P3.2 techniques round (2026-12-21):** technique populations
      pinned per file by the clean-room parser (`corpus-sweep.test.ts`
      TECHNIQUE_PINS) + import→export→import preservation evidence
      (`technique-roundtrip.test.ts`) + the FR-12.6 glyph vocabulary
      rendered (notes §17; showcase captures under
      `specs/fixtures/demos/p3/techniques/`). Measurement-basis note:
      the §5 counts above are the reference parser's per-SLOT
      occurrences over the 18 magic-accepted files; the pins are
      per-NOTE attributions over all 20 (slide 164+3+12=179). Bend
      magnitude stays unrecorded in TEF (notes §15f/§17c) — owner
      questions OQ-1..OQ-5 collected in notes §17c.
- [x] **Corpus gap (v0.11): CLOSED** — all four v1 instruments have ≥2
      samples; piano no longer needed.
- [x] Characterize long free-text comment fields + free-form instrument
      names in the probe work (new findings above) — **done:** probe dumps
      field lengths/contents; multi-KB arranger notes and free-form names
      confirmed (tef-format-notes §3).
- [x] Catalog section-marker + chord-name strings across Family B files
      (feeds 05 F11 chords + 04 Q4) — **done:** catalog in
      `specs/tef-format-notes.md` §4.
- [x] ~~Decide fate of Ban-CrippleCreek-Adv.pdf~~ — **resolved: the PDF
      was copied in by accident and has been removed from the corpus by the
      owner; inventory updated.**
- [ ] Cross-check: open 2–3 samples in TablEdit itself (if available) to
      confirm interpretation before locking parser design. — **PARTIAL:
      mountain_music + both debt files + gt-stringmap verified by the
      owner in TablEdit v3.05 a1 (§13). The P2.6 oracle-parity claim was
      corrected at the P2.6 review: "23/24 note-for-note identical"
      only holds if the diff harness normalized measure boundaries on
      both sides; the true boundary-normalization scope is 57 notes
      across seven files (notes §15f).**

## P2.6 parser round addendum (2026-12-21)

The clean-room TEF parser landed at `src/core/tef/` (work item P2.6):
both dialect families decode into the P1 core document model, with the
extras bag (IR-1/IR-2), user-facing byte-offset/region errors (IR-3),
encoding normalization (IR-5) and no source mutation (IR-4).

- **Corpus validation:** all 24 top-level files (20 corpus + 4 gt
  fixtures, incl. both debt files) + the 2 synthetic fixtures decode
  without crashes; per-file counts pinned in
  `src/core/tef/corpus-sweep.test.ts`.
- **Oracle diff (CORRECTED at the P2.6 review):** the reference parsers
  (development oracle only — never vendored, per the 2026-12-20
  clean-room decision) ran over the corpus. The original "note-for-note
  identical on 23/24 files" claim over-claimed: the §10
  measure-boundary normalization moves 57 note records across seven
  files (WhenTheRoll 22, Glory 13, unclouded_day 12, There Is Power 5,
  Desperado 3, leaning 1, gt-stringmap 1), and the reference reader at
  ba2ceff keeps the previous-measure `<= 0` behavior — so parity holds
  only if the harness normalized boundaries on both sides (in which
  case gt-stringmap is not a delta). The harness was ad-hoc and
  uncommitted; the corrected scope + methodology is recorded in notes
  §15f, and corpus note-parity is UNVERIFIED until a committed harness
  is re-run. One intentional delta stands: TremDiveReturn
  extras-bagging.
- **Full residual ledger** (v2 effect1 decision, type-bit-5 fret
  offset, preamble residual, writer-attribution status, tie-bit
  provisional mapping, bend magnitude, key-signature decode, GDAE
  ambiguity, percussion tracks, rests, duration enums 16/17):
  `specs/tef-format-notes.md` §15.

---

## Review-round byte-check addenda (combined spec review, 2026-12-20)

Read-only spot checks performed during the all-docs spec review. Sample
files were NOT modified; findings are recorded here for the P0.2 work.

- **Family A magic verified (all 8 files, offset 56):** `tbed` in
  Blackberry Blossom-1, Desperado, leaning_on_the_everlasting_arms,
  mountain_music, unclouded_day, WhenTheRoll; `debt` in Glory To His Name
  and There Is Power In The Blood Beginner Banjo — matches the inventory
  table above. ✅
- **The post-magic byte is usually NOT a printable digit:** the "version
  digit" hypothesis above only accounts for Desperado (`35` = '5'),
  mountain_music (`27` = '\''), and There Is Power (`30` = '0'). The other
  Family A files carry non-printable bytes there (Blackberry `13 06`,
  WhenTheRoll `9a 05`, unclouded_day `bc 06`, leaning `e5 05`, Glory
  `12 05`). In WhenTheRoll the post-magic region reads as an LE16
  (`0x059a` = 1434) followed by a monotonic LE32 table (`0x100, 0x124,
0x131, 0x145, 0x148, 0x14b, 0x164, 0x2a4, 0x3b0` …) — suggesting
  structured length/offset fields rather than an ASCII version digit.
  Feed into P0.2c.
- **Family B field order (tab-dooley, first 96 bytes):** `Doolley\0`
  (title), `[redacted]\0` (author), then `Arranged &
TablEdited by [redacted]\r\nkey of G, gDGBD…` — the author comes second
  and the key/tuning prose sits in a third field that contains `\r\n`
  internally. The structural description above (title → instrument/tuning
  line → author/source) needs byte-level confirmation of field order and
  terminators in P0.2a.
- **Family B magic scan (partial — 3 of 12 files):** no `tbed`/`debt` byte
  sequences anywhere in tab-dooley, Arkansas Traveler, or Are You Washed
  In The Blood Beginner Banjo. The remaining 9 files keep the
  whole-file-scan open item open (P0.2c); note binary-encoded content
  could in principle obscure a match, so treat as a strong early data
  point, not a conclusion.

## Reference-parser decode addendum (2026-12-20)

External reference parsers located and run over the whole corpus (NOT
vendored — LGPL-2.1; details in `specs/tef-format-notes.md` §12):

- **Family A = TEF v3, Family B = TEF v2** — the two dialect families are
  the two TablEdit generations handled by TuxGuitar's tef3/tef2 readers.
- v3 reference parser decodes all 6 `tbed` Family A files + the 4 owner
  gt fixtures; v2 reference parser decodes all 12 Family B files. The
  two `debt`-magic files are structurally identical TEF v3 — they parse
  fully once the magic bytes are patched in memory (legacy writer
  variant; import tolerates both magics; samples unmodified).
- **`gt-stringmap.tef` (owner, this round) pins the string-index
  convention:** location-embedded (measure/position/string packed in one
  LE32), 0 = 1st string (top tab line) counting down, banjo drone =
  last index. Ground truth verified: 6th-string note → idx 5,
  1st-string note → idx 0.
- Duration encoding corrected: duration byte = 5-bit class enum (0
  whole … 12 sixteenth, plus dotted/triplet/double-dotted values) +
  3-bit dynamics; the earlier "class codes 0x40/0x46/0x49/0x4c" reading
  was enum+dynamics packed together.
- Technique scan negative result withdrawn: effect bytes are present
  and in active corpus use (slides, hammer-ons, pull-offs, dead notes,
  LetRing, staccato, …).
- Structural decode of mountain_music complete; audible verification
  **PASSED (owner, 2026-12-20):** 24m 4/4, tempo 110, Banjo Open G 5
  strings, m4 pull-off, dotted quarters — all confirmed in TablEdit
  (`specs/tef-format-notes.md` §13). Both `debt` files also confirmed
  to open in owner TablEdit with no repair prompts; drone-rest behavior
  confirmed (no rest when the drone has no note). License decision:
  clean-room implementation, reference parser as oracle only.
