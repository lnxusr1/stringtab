# TEF format notes (working notes — unnumbered, per README Conventions)

Load-bearing working notes for the `.tef` deep-dive (06 P0.2). Not a spec:
this file carries no status and is exempt from the `NN-slug.md` and
frontmatter rules; the numbered specs (01–06) remain the contract. It is
the home of the three pins that gate work items: **duration unit base**
(gates P1.1), **banjo drone index** (gates P1.2), **Family A export
variant** (gates P2.7). Byte-verified findings are marked **[observed]**;
everything else is hypothesis until pinned. (2026-12-21: all three
pins fully closed — the course-wide-edit drone residual was resolved
by owner TablEdit verification. See §13/§14.)

Companion artifacts:

- Probe: `tools/tef-probe/probe.py` (P0.2a) — dumps field layout for both
  families; outputs committed under
  `specs/fixtures/tef-samples/probe-output/` (one dump per corpus file +
  `SUMMARY.txt`).
- Living corpus record: `specs/fixtures/tef-samples/ANALYSIS.md`.
- Spec surface: 04 (format requirements), 03 (duration model), 05 FR-8.x
  (tunings/drone).
- External reference (NOT vendored — LGPL-2.1, license review needed
  before any reuse): `thebadwells/tef-viewer` on GitHub (commit
  `ba2ceff`), `js/tef-parser.js` (TEF v3) + `js/tef2-parser.js` (TEF
  v2) — ports of TuxGuitar's tef3/tef2 readers, validated
  byte-identical against a Java reference dump. See §12.

## 1. Families and magic **[observed]**

- **Family A** (8/20 files): 56-byte binary preamble, then magic `tbed` at
  offset 56 in six files; byte-flipped `debt` in two (`Glory To His Name`,
  `There Is Power In The Blood`). The byte immediately after the magic is
  usually NOT a printable version digit (only Desperado `35`,
  mountain_music `27`, There Is Power `30` are printable); treat the
  post-magic region as structured fields, not an ASCII version.
- **Family B** (12/20 files): text fields at offset 0; **whole-file magic
  scan run over all 12: zero `tbed`/`debt` hits anywhere** (P0.2c closed).
  Family B is a distinct dialect, not a magic-offset variant of A.

## 2. Family A layout (probe-confirmed structure)

From `mountain_music.txt` and siblings:

1. **Preamble (0..56):** fixed-size header; first bytes vary per file
   (e.g. `00 00 05 03 a1 00 6e 00` vs `08 00 03 03 b1 00 78 00`), zeros
   dominate, and a `01 03`-style marker sits at offset 28. WhenTheRoll's
   post-preamble region reads as an LE16 followed by a monotonic LE32
   table — length/offset fields, not ASCII. **Semantics open** (P0.2c
   residual): candidate = track/offset table; pin deferred until the
   probe decode lands with owner cross-check.
2. **Magic + post-magic fields** (4 + ~16 bytes). **Decoded (§12):**
   LE32 @60 = offset of the first component record — verified on all 10
   `tbed` files; this is the "post-magic byte differs per file" mystery
   (it's the low byte of that offset, shifting with title length:
   stringmap `75` / guitar `72` / banjo `71` = 885/882/881 = each
   file's record-array start). The LE32 table @64+ = section offsets
   (256 = text-field start, etc.). Other header fields: byte 3 = major
   version (3); 6 = LE16 initial BPM (120 in the gt fixtures, 110 in
   mountain_music); 8/10 = chorus/reverb; 16-23 = 0; 84/88/128/132/140
   = LE32 block positions (text events/chords/reading list/URL/
   copyright; 0 = absent); 202 = LE16 4; 204-205 = `04 0a`.
3. **Text fields:** title (often the filename stem, e.g.
   `mountain_music.tef`), author (`Tabbed by [third-party tabber]`), then a run of
   `@`-prefixed single-char fields (~20 in mountain_music — per-string or
   per-track placeholders, semantics open), then **instrument/tuning names
   as readable text** — Family A stores them too (`Banjo Open G` in
   mountain_music; `in GDAE` text in WhenTheRoll), plus fragment fields
   (` Effect`, `  Ban`) whose record layout is open.
4. **Score region:** one long printable run in mountain_music
   (`001101130000=1W1:>899<>7F001P042S?//2100000000001:04/411101`)
   carrying the time signature (`04/4`) and tempo-like digits, followed by
   a short binary payload and TablEdit **print-layout macros**
   (`Page &p / &n`, …). ~~The printable run looks header-ish … the note
   payload appears to live in the binary region between the run and the
   print macros — encoding open~~ **Resolved via the reference parser
   (§12):** the region is the measures block (time signatures are stored
   PER MEASURE here) + track blocks + print metadata (footer text = the
   `Page &p / &n` macros; the two 128-byte page-header blocks = the
   `&c&2&t…` macros); the note payload is the 12-byte component-record
   array after them, terminated by LE32 `-1`. Audible verification still
   needs the owner.
5. **Tail padding:** large zero runs (mountain_music content ends ~700 of
   1955 bytes) — writers pre-allocate; parsers must not treat zeros as
   data.

## 3. Family B layout (probe-confirmed structure)

1. **Text fields at 0**, NUL-terminated, order (tab-dooley, byte-checked):
   title → author → prose field that **contains `\r\n` internally**
   (`Arranged & TablEdited by [third-party arranger]\r\nkey of G, gDGBD…\r\n<email>`).
   Field order/terminators: do not assume one field per line; length
   bounds unbounded (multi-KB arranger notes in the long-notes files).
2. **NUL padding run**, then binary records with `\001`/`\003` markers
   resembling Family A's content region; **track instrument names appear
   inline** after data runs (`…DDDDDDguitar`, standalone `bass`,
   `mandolin`). Record layout open (P0.2 decode).
3. **No magic anywhere** (§1).

## 4. Catalog (feeds 05 F11 chords + 04 Q4) **[observed]**

- **Section markers:** Verse, Chorus, Part A, Part A Variation, Part B,
  plus keyed variants (`Verse- G`, `Chorus- G`) and `Verse Solo` /
  `Chorus Solo`; Family B also lower-case (`verse:`, `chorus:`,
  `part B`, `part C`).
- **Chord strings:** `G chord`, `C chord`, `D chord` (tab-dooley);
  `(G D)` / `C C F C` style runs near Family A track data; encoded
  chord-like runs near Family B headers (`CF A@`, `CD A`` in Nobody Knows
You). Chord **diagrams** are first-class with measure ranges
(`Chord Diagrams for 1st Guitar (ms. 1 - 38)`, The World Is Waiting) —
  P0.2e decode target.
- **Keys:** in Family B instrument/prose lines (`Key of D`, `Key of B
flat`, `key of G`), in Family A section markers (`Verse- G`).
- **Capo:** `Capo 2`, `Capo 3` in text fields (Ban-AngelineBaker-Bas,
  Others) — feeds P0.2f parity check.
- **Tunings:** `gDGBD`, `GDAE`, `Drop C Tuning` as readable text.

## 5. Technique scan (P0.2h) — superseded 2026-12-20

Original text-scan result was negative (no readable technique markers).
**That conclusion is withdrawn:** the reference parser (§12) locates
techniques as BINARY fields in every 12-byte component record
(effect1/effect2/effect3 bytes — §10), and a corpus-wide decode finds
them in active use across 18/20 parsed files: Slide=164, HammerOn=156,
DeadNote=281, PullOff=68, Brush=20, Choke=5, PalmMute=1, Bend=2,
BendRelease=1 (effect1); LetRing=863, Rasgueado=236, Slap=255,
Staccato=793, GhostNote=1 (effect2); effect3 carries HammerOn=42,
Brush=25, NaturalHarmonic=33, Choke=18, Roll=11, PullOff=8. P3.2
verification material therefore EXISTS in the corpus (mountain_music m4
PullOff is a minimal case); effects with no observed corpus instance
(effect1 Vibrato/Tremolo/Tap/Roll/NaturalHarmonic/ArtificialHarmonic so
far) may still need synthetic fixtures — **LANDED 2026-12-21 (P2.6):
`specs/fixtures/tef-samples/synthetic/` + generator
`tools/tef-fixtures/build-synthetic.mjs` (§15a)**. v2 caveat: ~half the notes in
four Family B files (Nobody Knows You, Out Of Nowhere, The World Is
Waiting, wildwoodflower) carry the high bit set on the effect1 byte —
flag-like, semantics unattributed — **DECIDED 2026-12-21 (P2.6): exact
population measured + decision recorded in §15b.**

## 6. Pins and gates (the load-bearing part)

| Pin                     | Status                                                  | Gates                     | What would pin it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------- | ------------------------------------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Duration unit base      | **PINNED (2026-12-20, §13)**                            | P1.1 (03 duration model)  | Position grid decoded: 16 sixteenth-note positions per 4/4 measure, 32 location units per position per string, 8 per string; duration = 5-bit class enum + 3-bit dynamics; dotted/triplet/double-dotted enum values observed in corpus use (§5). Owner audible/visual verification PASSED (§13): mountain_music = 24m 4/4, tempo 110, m4 pull-off, dotted quarters — all confirmed in TablEdit. Downstream: align the 03 duration model (work item, not a gate)                                                                                                         |
| Banjo drone index       | **PINNED (2026-12-21, §8/§10/§13/§14)**                 | P1.2 (registry, FR-8.2.2) | TEF string-index convention decoded AND ground-truth verified (gt-stringmap): location-embedded, 0 = 1st string (top line) counting down, drone = last index. Drone rests CONFIRMED by owner 2026-12-20: no rest drawn on the drone line when it has no note. Course-wide-edit residual CLOSED 2026-12-21 (§14): owner TablEdit transpose test — drone note participates in document-wide edits but is re-notated off the drone line; StringTab keeps the FR-8.2.2 exclusion as its data-model rule                                                                     |
| Family A export variant | **PINNED for import; export target = `tbed` (§12/§13)** | P2.7 (serializer)         | The two `debt` files are structurally identical TEF v3 — they parse fully once the magic is patched in memory, AND the owner confirmed both open in TablEdit v3.05 a1 with NO repair prompts (2026-12-20). v3.05 a1's own output is `tbed` (all gt fixtures) → serializer writes `tbed`; `debt` = legacy writer variant, import-tolerated per IR-1/IR-2. Final serializer check = ER-1 owner checklist at the phase gate — P2.7 serializer LANDED 2026-12-21 (§16): deterministic `tbed` writer, RT/property suites green, gt-guitar re-exports byte-identically (§16f) |

Until each pin lands, the corresponding work item builds against the
hypothesis recorded here and re-validates when the pin flips.

## 7. Owner-dependent tasks (cannot be closed here)

- ~~P0.2b audible verification of the decode~~ **CLOSED 2026-12-20
  (§13):** owner confirmed in TablEdit — mountain_music = 24m 4/4,
  tempo 110, "Banjo Open G" 5 strings, m4 pull-off, dotted quarters in
  multiple places.
- P0.2d writer-version attribution cross-check in TablEdit (owner's
  install); hypothesis so far: Family A ≈ TablEdit-line writer, Family B ≈
  lesson-pack author ([third party]) possibly a different TablEdit
  version or tunefox — unconfirmed. Both `debt` corpus files now known
  to open cleanly in v3.05 a1 (§13); attribution remains non-blocking.
- ~~P0.2f capo display-convention parity check (05 Q4)~~ **CLOSED via §11
  owner observation** (as-written frets + capo annotation; "c2"/"5c2"
  markers). Owner clarification (2026-12-24, AngelineBaker): "c2 / 5c2"
  = capo on the top four strings at fret 2 AND a capo on the 5th string
  at BODY fret 7 — which is fret 2 in that string's own space (the
  5th string's nut sits at body fret 5). Every string's frets are
  therefore nut-relative and a SINGLE string-local capo-2 annotation is
  faithful; the decode applies no capo arithmetic at all.
- P0.2g secondary-reader verification (TuxGuitar / tunefox import) —
  **DEFERRED (owner, 2026-12-21):** owner has no access to either
  reader. 04 claims stay unamended until it lands.

## 8. Banjo drone index pin (PINNED 2026-12-21 — gates P1.2)

Confirmed by owner domain knowledge + pitch arithmetic (this round):

- Open-string pitches, Open G `gDGBD`: 4th D3, 3rd G3, 2nd B3, 1st D4,
  5th drone g4.
- **Equivalence cross-check:** drone fret 0 (open g4) ≡ 1st string fret 5
  (D4 + 5 semitones = G4) ≡ 3rd string fret 12 (G3 + octave). The drone
  open is a perfect fourth above the 1st string open. A parser reading
  drone-0 must yield G4; this is a unit-testable invariant for P1.2.
  **Confirmed in TablEdit by the owner:** “a 0 on the 5th string matches a
  5 on the first string in tone.”
- **Internal index (0-based, low→high by open pitch):** 0 = 4th (D3),
  1 = 3rd (G3), 2 = 2nd (B3), 3 = 1st (D4), **4 = drone (g4)** — the
  drone sorts above the long strings by open pitch (the fret-5 equivalence
  concerns playable pitch, not tuning order).

| Physical string | Open | Internal idx | UI string no. | Tab line (top→bottom, mockup) |
| --------------- | ---- | ------------ | ------------- | ----------------------------- |
| 4th             | D3   | 0            | 4             | 4th                           |
| 3rd             | G3   | 1            | 3             | 3rd                           |
| 2nd             | B3   | 2            | 2             | 2nd                           |
| 1st             | D4   | 3            | 1             | top                           |
| 5th (drone)     | g4   | 4            | 5             | bottom                        |

**Confirmed by owner TablEdit session (v3.05 a1):**

- Tab-line order: **drone sits at the bottom as the 5th string; the top
  string is the high D** — matches the mockup (top→bottom D B G D g).
- Capo interaction: with capo on, fret numbers stay as-written and the
  drone equivalence is unchanged (owner observation). PLAYBACK amendment
  (owner audit 2026-12-25): playback HONORS the capo in tone — the open
  strings transpose by the capo (sounding pitch = tuning open + capo +
  written fret; TablEdit sounds the capo'd open and written frets stack
  on top). The display convention (P0.2f) and the decode (nut-relative
  bytes, no capo arithmetic) are untouched, and serializer.ts is
  symmetric (byte = 96 − open − capo), so round-trips keep both.
  Per-string capo
  display (e.g. AngelineBaker's "5c2" = body-fret 7 on the 5th string)
  is a RENDERING of the same string-local capo — see §7 P0.2f; the
  model's single per-track capo field cannot carry body-fret positions
  and does not need to (frets are nut-relative).

**Still provisional / unresolved:**

- ~~TEF string-index convention for round-trip~~ **PINNED (§10/§12):**
  the file convention is NOT the internal index — it is location-
  embedded, 0 = 1st string (top tab line) counting down, drone = last
  index. Mapping to the §8 internal index: long strings reverse
  (tef = (n_long − 1) − internal); the drone is last in both
  conventions. Ground truth: gt-stringmap (6th string → idx 5, 1st
  string → idx 0).
- ~~Rests on the drone line~~ **CONFIRMED by owner 2026-12-20 (§13):**
  "no rest if no note by default" — TablEdit draws no rest on the drone
  line when the drone has no note; uniform behavior (rest ignores
  string).
- ~~Course-wide edit excludes the drone (FR-8.2.2)~~ **RESOLVED
  2026-12-21 (§14):** owner TablEdit transpose test recorded; StringTab
  keeps the exclusion as its data-model rule (drone not in any course),
  TablEdit behavior logged as reference only.

P1.2 may start against these provisional rows with a re-validation
checklist attached to the registry PR.

## 10. Ground-truth fixture decode (owner-authored, TablEdit v3.05 a1)

Files: `gt-banjo.tef`, `gt-guitar.tef`, `gt-guitar-capo.tef`,
`gt-stringmap.tef` (owner). All Family A (`tbed` @ 56).

**Decoded from the headers (real content):**

- **Tuning field:** per-string bytes in tab-line order (string 1 first;
  banjo drone last), value = 96 − MIDI open pitch (v3.05 a1); the
  reference parser refines this to open pitch = 96 − byte − capo (§12).
  Guitar `20 25 29 2e 33 38` = E4 B3 G3 D3 A2 E2; the capo file shifts
  every byte −2 (sounding = open + capo) — capo convention confirmed at
  byte level. Banjo `22 25 29 2e 1d` = D4 B3 G3 D3 g4, drone last — §8
  tab-line order confirmed in the file itself.
- **MIDI instrument field:** the LE32 at tuning−12 (guitar `19 00 00 00`
  = 25, banjo `69 00 00 00` = 105) = the track's General MIDI program
  number (25 = guitar family, 105 = banjo) — the old "mystery field",
  confirmed by the reference parser's track decode (§12).
- **Capo field:** LE32 in the track block (offset shifts with title
  length): 0 no capo, 2 with.
- **String count:** LE32 in the header (5 banjo / 6 guitar).
- **Filename:** length-prefixed string early in the header; subsequent
  offsets shift with its length.
- ~~Post-magic byte and one further header field differ per file for
  reasons not yet attributed~~ **resolved (§12):** LE32 @60 = offset of
  the first component record; the "post-magic byte" is its low byte,
  shifting with title length (stringmap `75` / guitar `72` / banjo `71`
  = 0x375/0x372/0x371 = 885/882/881 = each file's record-array start).

**Component records (CORRECTED layout — supersedes the earlier
`[fret+1][duration][6 zeros][LE32 C]` reading, which had both the field
rotation and the semantics wrong):** the note data lives in a tail array
after the print-macro region: 12 bytes per component, terminated by
LE32 `-1` (`ff ff ff ff`):

```
[location: LE32][componentType][b0][b1][b2][b3][b4][b5][b6]
```

- **location** = packed layout position (this is the old "C"/"V" —
  meaning resolved, §12): measure → position-in-measure (sixteenth-note
  grid) → string, decoded per TEPosition.createPositionFromLocation:
  `VALUE_PER_STRING = 8`, `VALUE_PER_POSITION_PER_STRING = 32`, 16
  positions per 4/4 measure (time-signature-scaled). String index =
  (location mod (32 × totalStringCount)) div 8, with **0 = 1st string
  (top tab line) counting down; the banjo drone is the last index** —
  i.e., the file convention is NOT the §8 internal index (mapping in
  §8). The old "monotonic C / constant banjo delta 632" is explained:
  Δlocation = Δposition × (32 × stringCount) + Δstring × 8 (guitar
  stringCount 6 → quarter-step 760 with a −8 per string change; banjo
  5 strings → 632 = 640 − 8).
- **componentType:** fret = (byte & 0x1F) − 1; bit 6 = grace note, bit 7
  = pitch-shifted. Known non-note component types (skipped, not notes):
  `0x33 0x35 0x36 0x37 0x38 0x39 0x3D 0x75 0x78 0x7D 0x7E 0xB6 0xB7
0xBD 0xBE 0xF5 0xFD 0xFE` — `0x33`/`0x39`/`0x78` occur in corpus files
  (mountain_music, Blackberry Blossom, WhenTheRoll). `0xF5` joined the
  list 2026-12-27 on owner verification (Glory To His Name .tef +
  TablEdit screenshot): its fret field is a chord-position / special-
  symbol id, NOT a fret — TablEdit shows a symbol there with no fret
  number. Not modeled; carried losslessly as v3-symbol extras (the
  components pre-fix decoded as phantom fret-20 notes — owner report).
- **b0:** duration = bits 0-4, a class enum — 0 whole, 1 dotted half,
  2 whole triplet, 3 half, 4 dotted quarter, 5 half triplet, 6 quarter,
  7 dotted eighth, 8 quarter triplet, 9 eighth, 10 dotted sixteenth,
  11 eighth triplet, 12 sixteenth, 13 dotted 32nd, 14 sixteenth
  triplet, 15 32nd, 18 64th, 19/22/25/28 double-dotted (half/quarter/
  eighth/16th), 31 dotted whole — plus dynamics = bits 5-7 (0=FFF …
  7=PPP). The gt fixtures' "class codes" 0x40/0x46/0x49/0x4c = enum
  0/6/9/12 (whole/quarter/eighth/16th), each with dynamics 2 ('F', the
  writer default). Dotted/triplet/double-dotted enum values are in real
  corpus use (§5 scan: enums 1, 4, 7, 8, 11, 14, 19 observed).
- **b1-b6:** effect1 + voice/alteration bits; pitch-shift/grace effect;
  effect2/effect3 (nibbles); font preset/stabilo; fingering/stroke;
  tie/beam flags (bit 5 + bit 1). Zero in the minimal gt fixtures;
  non-zero in real songs (§5 scan).

**gt-stringmap ground truth (the disambiguating fixture — same fret,
same duration, different strings):** measure 1 = 6th string fret 5
quarter; measure 2 = 1st string fret 5 quarter. Decoded exactly as
entered: rec0 location 40 → measure 1 position 0, **string idx 5 =
6th string**, fret 5, duration enum 6 (quarter); rec1 location 3072 →
**string idx 0 = 1st string**, fret 5, quarter. The two records differ
ONLY in location (40 vs 3072): fret byte (0x06), duration byte (0x46)
and the payload bytes are identical — the string index lives inside
location, not in a separate field. A whole-file diff vs gt-guitar
confirms no string information anywhere else (the only differences are
the instrument-name field — stringmap's is empty, guitar's "Guitar" —
and the record array itself).

**Edge case (location at a measure boundary):** stringmap rec1
(location = 3072 = exactly one 4/4 measure) decodes to measure index 0
with positionInMeasure = 16 — the ported TEPosition logic keeps the
measure index unincremented at the boundary (`loc − wholeMeasure ≤ 0`).
Musically it is measure 2 beat 1 (as the owner entered). Our importer
should normalize position 16-in-4/4 → next measure position 0 (or
replicate TuxGuitar's behavior after a cross-check — P0.2g).

**Cross-fixture confirmation:** gt-guitar decodes to m1 whole note
string 6 fret 0, then m2 a string-crossing run (Q str5 f1, Q str4 f2,
E str3 f3, E str3 f2, S str2 f1, S str2 f2, S str1 f3, S str1 f4) —
positions on the sixteenth grid (0, 4, 8, 10, 12, 13, 14, 15), all
consistent. gt-banjo: whole note on the DRONE (idx 4 = last index — §8
tab-line order confirmed a second time), quarters climbing strings
idx 3→0, frets 1→4. gt-guitar-capo: identical notes + locations to
gt-guitar (capo does not touch the records — the §11 as-written
convention holds at byte level).

## 11. Owner TablEdit observations (v3.05 a1) — capo, bends, version

- **TablEdit version in use: v3.05 a1** (owner, this round). Recorded for
  P0.2d attribution context and as the serializer target variant for P2.7
  (corpus writer attribution still open).
- **Capo convention (Q4 / FR-8.1.4 / P0.2f — closed):** TablEdit annotates
  the capo at measure 1 — owner observed “c2” above the string tunings and
  “5c2” below, nearest the 5th string — while fret numbers stay
  **as-written** (open strings read 0; the drone-0 ≡ 1st-fret-5 equivalence
  is unchanged with capo on). Our import/export follows: as-written frets
  - a capo annotation field, not shifted numbers.
- **Bend/release convention:** magnitudes are fractions in whole-tone
  units (TablEdit “1/4 bend” = push up 25% = quarter tone — matches our
  1/4, 1/2, 3/4, 1 vocabulary). A release is a **separate event** drawn as
  a down-pointing arrow plus the fraction of how far down; “one bend does
  not go up and back down” — the bend glyph never carries a return path.
  Mockup updated accordingly (m5 bend glyph + separate release glyph).
- **Drone tab-line position:** bottom, as the 5th string (see §8).

## 9. Probe usage

```sh
python3 tools/tef-probe/probe.py specs/fixtures/tef-samples \
        --outdir specs/fixtures/tef-samples/probe-output
```

Read-only; never modifies samples. Re-run after any corpus change;
commit outputs with the ANALYSIS.md update.

For structural decode (not byte dumps), the external reference parser
(§12) runs under node against the whole corpus; it is NOT vendored
(LGPL-2.1) — fetch on demand, do not commit without license review.

## 12. Reference parser + corpus-wide decode (2026-12-20)

**External reference located:** `github.com/thebadwells/tef-viewer`
(LGPL-2.1, commit `ba2ceff`, pushed 2026-10) — `js/tef-parser.js` (TEF
v3) and `js/tef2-parser.js` (TEF v2), ports of TuxGuitar's
`desktop/TuxGuitar-tef/src/app/tuxguitar/io/tef3/TEInputStream.java`
and the tef2 reader (helge17/tuxguitar), which the repo validates
byte-identical against a Java reference implementation. This supersedes
much of the guesswork in §2-§3 and §10. Do NOT vendor the code without
license review; treat as reference documentation.

**Coverage run against the 20-file corpus [observed]:**

- v3 parser: all 6 `tbed` Family A files parse (Blackberry Blossom
  16m/122 notes; Desperado 24m/114; WhenTheRoll 4 tracks/39m/1063;
  leaning 2 tracks/35m/371; mountain_music 24m/64; unclouded_day 3
  tracks/71m/1109) + all 4 gt fixtures.
- v2 parser: all 12 Family B files parse (tab-dooley 4 tracks/38m/967
  notes; Nobody Knows You 4 tracks/102m/3010; The World Is Waiting 7
  tracks/206m/4282; etc. — track counts match the ANALYSIS.md
  inventory).
- The two `debt` files (Glory To His Name, There Is Power) fail the v3
  parser ONLY on its magic check: structurally they are plain TEF v3
  (same version byte 3, same 202/204-205 constants, same text layout,
  plausible component offsets at @60). Parsing an in-memory copy with
  the 4 magic bytes patched to `tbed` decodes them fully: Glory = 34m
  4/4, 245 notes, "Banjo open G", HammerOn/PullOff/Slide; There Is
  Power = 33m 4/4, 250 notes, "Banjo Open G", Slide/PullOff. (bpm
  fields read 120 / 200 — the 200 is odd for a beginner hymn; worth an
  audible/tempo check.) `debt` = legacy writer variant, structure
  identical; import must accept both magics (IR-1/IR-2). Samples were
  NOT modified — the patch test was in-memory only.

**Family A (v3) structure as consumed by the reference [observed]:**
256-byte file header (byte 3 = major version 3; 6 = LE16 initial BPM;
8/10 = chorus/reverb; 16-23 = 0; 56-59 = `tbed`; 60 = LE32
component-array offset; 64+ = LE32 section-offset table; 84/88/128/132/
140 = LE32 block positions, 0 = absent; 202 = LE16 4; 204-205 = `04
0a`), then length-prefixed song-metadata strings (title, author,
comments, notes, [url], [copyright], lyrics — LE16 length INCLUDING
terminator; reading stops at the first NUL), optional chord
definitions, measures block (LE16 size−4, LE16 count, skip 4; per
measure: flags, ?, key sig, ?, time-signature denominator, numerator —
time signatures are PER MEASURE), track blocks (LE16 max size, LE16
count; per track: string count, skip 7, MIDI instrument, skip 2,
transposition, capo, skips, pan, volume, skip, tuning bytes, skip
12−strings, NUL-terminated name), print metadata (footer text + two
128-byte page headers), optional reading list, then 12-byte component
records (§10) terminated by LE32 −1.

**Family B (v2):** no magic, no 256-byte header; three NUL-terminated
strings in a 200-byte info block; finer native position grid (256 units
per 4/4 measure vs v3's 16 — the v2 parser rescales to the v3
convention); duration/dynamics/effect tables numerically identical to
v3 **[SUPERSEDED for the effect slots — §23 (2026-12-26 owner report):
the "numerically identical" effect-table claim was a v3 projection
verified only against the reference tef2 reader's TuxGuitar-line
reading, never against TablEdit; data[5] rides unattributed (the §23
retirement — AMENDED by §23f: the owner's cross-check answer confirms
no ghost/let-ring/slap). AMENDED by §23f (owner cross-check answer,
same day): data[4] is the GESTURE byte — {0x01,0x02,0x03,0x05} =
hammer-on/pull-off/slide/brush attribute (the owner's TablEdit shows
those four families in the report file; the values share the v3
effect1 code space); the non-gesture data[4] values + data[5] ride
unattributed. Duration/dynamics stay numerically identical (owner-
verified independently)]**;
tuning = 96 − byte with NO capo term (capo applied separately as a
track offset in the TuxGuitar model — unlike v3). Track instrument
names inline (the `…guitar`/`bass`/`mandolin` strings of §3) are
track-block names.

**Open residuals after this round:**

- `debt` magic semantics: writer/version attribution (P0.2d) still open,
  but NON-BLOCKING — both files open in owner TablEdit v3.05 a1 with no
  repair prompts (§13); export target = `tbed` pinned. P2.6 addendum:
  the debt writer emits component type `0x3e` (215 instances in "There
  Is Power"; zero in the tbed files) — a type the reference reader
  REJECTS outright; our parser extras-bags them per IR-1 (§15e).
- v2 effect1 high-bit flag semantics (four files, ~half the notes) —
  **DECIDED 2026-12-21 (P2.6): exact population measured, unknown →
  extras bag, never attributed (§15b).**
- ~~Owner audible verification (P0.2b)~~ **CLOSED 2026-12-20 (§13).**
- Multi-track location splitting (stringInMeasure spans tracks by
  stringCount) — exercised by the WhenTheRoll/unclouded_day/leaning
  parses; ~~worth an explicit unit test when the P1 parser lands~~
  **explicit unit test landed 2026-12-21 (P2.6, `position.test.ts`).**

## 13. Owner verification round 3 + license decision (2026-12-20)

**P0.2b PASSED.** Owner opened `mountain_music.tef` in TablEdit v3.05
a1 and confirmed every decode point: 24 measures of 4/4; tempo 110;
track "Banjo Open G", 5 strings; measure 4 contains a pull-off; dotted
quarters present in multiple places. The structural decode (§12) is
therefore owner-validated; the duration-unit pin flips to PINNED.

**`debt` variant read-tolerance CONFIRMED.** Both `debt` files
(`Glory To His Name - C Position`, `There Is Power In The Blood
Beginner Banjo`) open in TablEdit v3.05 a1 with no repair prompts.
Import must accept both magics (IR-1/IR-2); export target = `tbed`
(what v3.05 a1 itself writes). Note: There Is Power's bpm field reads
200 — odd for a beginner hymn; the owner did not flag the tempo as
wrong on open, but keep it in mind if P2.7 round-trips that file.

**Drone rests CONFIRMED.** Owner: "no rest if no note by default" —
no rest glyph on the drone line when it has no note (closes the §8
rests residual). Course-wide edit exclusion remains unconfirmed.

**License decision (owner, 2026-12-20): CLEAN ROOM.** The P1 parser and
P2.7 serializer are written from the encoding documented in §10/§12 —
no code from `thebadwells/tef-viewer` or TuxGuitar (LGPL-2.1) is copied
into this repo. The reference parser remains useful as a development
oracle: run it against the corpus, diff its note dump against ours,
without importing its source. (If that ever changes, an explicit
license review gates it.)

**Deferred by owner:** thin-effect ground-truth fixture (vibrato/
tremolo/tap/bend-release/palm-mute/ghost-note — §5 lists the gaps);
P0.2g TuxGuitar cross-check (owner confirmed 2026-12-21: no access to
TuxGuitar or tunefox — DEFERRED; 04 claims stay unamended).

## 14. Owner verification round 4 (2026-12-21): course-wide-edit drone residual

**Test (owner, TablEdit v3.05 a1):** `gt-banjo.tef`, transpose up 1
interval, all measures. TablEdit scopes transpose by measure (default
all measures, can be narrowed to specific ones); there is no
course-scoped transpose equivalent, so this is a document-wide
operation test.

**Observed [observed]:**

- The drone note (5th string, fret 0 = g4) **was transposed**: g4 →
  g♯4, and re-notated on the **1st string fret 6** (the equivalent
  pitch position) — it left the drone line rather than staying in
  place at drone fret 1.
- All other strings' notes **stayed on their original strings**.
- Mechanism unattributed: TablEdit treats the drone as editable
  content but does not treat it as a re-fret target.

**Decision (owner, 2026-12-21): StringTab keeps FR-8.2.2 as written** —
the drone is excluded from course grouping as a data property (not in
any course, so course-scoped edits never touch it). TablEdit's own
behavior is internally inconsistent here (transposes the drone's pitch
but re-notates off the drone line), and StringTab has no transpose
feature (05 FR-3.3.3 withdrawn in v0.27), so the observation is
recorded as reference data only. **Drone pin closes fully; P1.2
unblocked.**

## 15. P2.6 parser round (2026-12-21) — clean-room decode + residual ledger

The P2.6 parser (`src/core/tef/`) landed this round, written clean-room
from §10/§12 + ANALYSIS.md per the 2026-12-20 license decision (§13):
the reference parsers ran as the development ORACLE only (corpus note
dumps diffed against ours; never imported, never vendored). This section
is the working record of what the round pinned, decided, and left open.

### 15a. Synthetic technique fixtures — P0.2h/P2.6 residual CLOSED

`specs/fixtures/tef-samples/synthetic/` holds two owner-free fixture
files generated by `tools/tef-fixtures/build-synthetic.mjs` (committed,
regenerate with `node tools/tef-fixtures/build-synthetic.mjs`):

- `synthetic-techniques-v3.tef` — Family A, banjo Open G, 4/4, 4
  measures: effect1 Vibrato/Tremolo/Tap/Roll/NaturalHarmonic/
  ArtificialHarmonic (the §5 zero-corpus-instance list), bend,
  bend-release, slide + effect3 overflow, effect2 LetRing, eighth
  triplet, dynamics spread, a tie pair (both bit directions), a grace
  note (componentType bit 6), and a rest component (0x33).
- `synthetic-techniques-v2.tef` — Family B, same effect coverage in v2
  encoding, plus the effect1 high-bit decision case (0x8A), the
  attribute-candidate case (0x20), a chord component + chord definition
  ("Am"), and a text-section entry.

Both decode cleanly (golden tests in
`src/core/tef/technique-fixtures.test.ts`). They are P3.2 verification
material: when the technique glyphs land, every FR-4.x technique has
decode coverage in both families. Import→serialize round-trip of the
fixtures is P2.7 work (the serializer re-emits them from the model +
extras bag).

### 15b. v2 effect1 "high bit" caveat — DECIDED (P2.6)

§5/§12 flagged "~half the notes in four Family B files carry the high
bit set on effect1". The P2.6 corpus scan measured the exact
population: it is NOT bit 7 — it is **any bit above the 4-bit code
field** (values ≥ 16; the oracle renders them as `undefined`):

| File                 | notes | effect1 ≥ 16 | of which bit 7 set |
| -------------------- | ----- | ------------ | ------------------ |
| Nobody Knows You     | 3010  | 1840         | 2                  |
| Out Of Nowhere       | 3008  | 1819         | 44                 |
| The World Is Waiting | 4282  | 2923         | 15                 |
| wildwoodflower       | 700   | 339          | 0                  |

(Other Family B files: zero — the Ban-* lesson packs carry type-bit-5
notes instead, §15c. The counts above are component-space; the oracle
"undefined effect1" counts match exactly.)

**Decision (task-preferred option, IR-1 spirit): effect1 values ≥ 16
are UNKNOWN — never attributed; the raw byte rides the extras bag
(`v2-note-flags` entries) so P2.7 can re-emit it.** Rationale: the
reference reader ignores these values too (its switch only matches
1..15), §5 left the semantics unattributed, and clean-room discipline
says record-and-park rather than invent.

**Candidate hypothesis recorded, NOT applied:** v2 effect1 bits 4-7 may
mirror the v3 b1 layout — attributes (bits 4-5: UpperVoice=2 /
LowerVoice=3) + alterations (bits 6-7: sharp/flat/natural). The value
distribution is consistent with it (32=attributes-2, 48=attributes-3,
56=PalmMute+LowerVoice, 60/61=Bend/BendRelease+LowerVoice…), but
nothing in the corpus or the reference pins it, and applying it would
diverge from the oracle. Verification path if anyone wants to close it:
owner opens one of these files in TablEdit and checks whether the
affected notes carry voice/accidental attributes.

### 15c. v2 type-bit-5 fret offset — RESOLVED 2026-12-24: NOT an offset (owner TablEdit reading reverses the P2.6 decision)

The reference tef2 reader adds `data[5]` to the fret when the
component type byte's bit 5 is set (the oracle ports it faithfully).
On five corpus files this yields implausible frets (up to 219 —
wildwoodflower fret 9 + data[5] 210):
wildwoodflower (101 notes, data[5] 198-210), Man-NoPower (60, 96/128),
Arkansas Traveler (10, 161-165); smaller populations in OON/TWIW. The
Ban-* lesson packs also carry type-bit-5 notes but with small data[5]
values — Ban-* packs 1-3; "Are You Washed In The Blood Beginner Banjo"
tops out at 18 (65 notes, values 2/3/6/12/18). All plausible fret
offsets. (Review-pass correction 2026-12-21: the original "(1-3)"
covered the Ban-* packs only.)

**Decision: reference-faithful decode + per-file warning + this
residual.** The parser does not "fix" the reference behavior (that
would be inventing semantics) and does not drop the notes (IR-1). The
raw bytes ride `v2-note-flags` extras. Candidate readings (unverified):
a writer-side flag byte the legacy reader misreads as a fret offset, or
a genuine offset feature for high-fret instruments. Non-blocking: the
affected files are legacy lesson packs; the export target is unaffected.

**AMENDMENT 2026-12-24 — DECIDED: the offset reading is WRONG; frets
decode as written (`lower5 - 1`), globally, for every v2 file.** The
owner's TablEdit reading (the oracle) of Ban-AngelineBaker-Bas, track 0
("Banjo Solo"), measure 1, refutes it note-for-note — candidate reading
1 ("a writer-side flag byte the legacy reader misreads as a fret
offset") wins.

**Owner ground truth (TablEdit, authoritative) — measure 1 reads:**
2nd-string hammer-on 0→1, then open 5th string, then a 2 on the 1st
string, then a QUARTER at fret 1 on the 2nd string, and the measure
ends with an open 5th string and a 2 on the 1st string. Capo: the
owner writes "c2 / 5c2" above/below the strings (see §11) — the file
carries it twice: the track-block byte (`block[12]` = 2) and the
author-field prose ("Basic Banjo,Key of D, Drop C Tuning- Capo 2").

**Byte-level reconciliation** (components at offsets 258-305; the
owner's "2nd/1st/5th string" map onto our indices via the §8/§10
convention — TablEdit numbers 1..5 with 5 = drone, 1 = top line; the
file counts 0 = 1st string down, drone last; the model reverses the
long strings and keeps the drone fixed: owner 2nd → file 1 → model 2
(B3), owner 1st → file 0 → model 3 (D4), owner 5th (drone) → file 4 →
model 4):

| Component | Bytes               | Pos | String (file→model) | Fret (`lower5-1`) | data[5] | Effect bytes       | Owner reading                     |
| --------- | ------------------- | --- | ------------------- | ----------------- | ------- | ------------------ | --------------------------------- |
| c2 @270   | `00 01 21 49 01 01` | 0   | 1→2 (2nd)           | 0                 | 1       | effect1=1 HammerOn | hammer-on 0→1 (SOURCE)            |
| c3 @276   | `20 01 02 49 00 00` | 32  | 1→2 (2nd)           | 1                 | 0       | —                  | hammer-on 0→1 (TARGET)            |
| c6 @294   | `40 04 21 49 00 01` | 64  | 4→4 (drone)         | 0                 | 1       | effect2=1 LetRing  | "open 5th string"                 |
| c0 @258   | `60 00 23 49 00 03` | 96  | 0→3 (1st)           | 2                 | 3       | effect2=3 Rasg.    | "2 on the 1st string"             |
| c4 @282   | `80 01 22 46 00 01` | 128 | 1→2 (2nd)           | 1                 | 1       | effect2=1 LetRing  | "QUARTER at fret 1 on 2nd string" |
| c7 @300   | `c0 04 21 49 00 01` | 192 | 4→4 (drone)         | 0                 | 1       | effect2=1 LetRing  | closing "open 5th string"         |
| c1 @264   | `e0 00 23 49 00 03` | 224 | 0→3 (1st)           | 2                 | 3       | effect2=3 Rasg.    | closing "2 on the 1st string"     |

Duration codes: 9 = eighth (all but c4), 6 = QUARTER (c4 — the owner
called it out); dynamics 2 ('f') throughout; onsets tile the measure
exactly (0,2,4,6,8,12,14 sixteenths; the quarter spans 128→192).
Measure 0 additionally carries c5 @288 (`00 04 1d 04 03 00`, lower5 =
29, the scale/special/syncopation set) at position 0 — measure 1
lacks it; the note payloads of the two measures really do repeat (the
probe's "m1 identical to m0" is the file repeating, not a split bug;
m1's components mirror m0's modulo the position high byte).

The old decode added `data[5]` to the fret on every bit5 note (c2→1,
c0/c1→5, c4→2, c6/c7→1) — every one of those frets is wrong against
the reading (the "open 5th string" notes decoded as drone fret 1,
breaking the §8 drone-0 ≡ 1st-string-fret-5 equivalence the owner
confirmed). `lower5 - 1` matches the reading on all seven notes.

**Evidence that `data[5]` is the effect2/effect3 byte (§12) and not an
offset, beyond the owner reading:**

1. The v3 reader (`tef-parser.js` line: `fret = (componentType &
0x1f) - 1`) IGNORES type-bit-5 entirely — the offset is a
   tef2-lineage-specific reading (a port of the TuxGuitar tef2 reader),
   not a format-wide fact. Our v3.ts already records bit 5 as
   unattributed/ignored (§15f); v2 now agrees.
2. OON/TWIW carry data[5] ≠ 0 on NON-bit5 notes (values 1/7/13/14/
   34 (×2)/48/66/67/80/81 — let-ring/staccato/roll/slap/brush
   nibbles) with
   bit5 clear: the byte is the effect2/3 field there, with no offset
   semantics anywhere (§12 pins "effect2/effect3 into the nibbles of
   one byte" for v2; the §5 effect counts depend on it).
3. In the Ban-* packs + AYWB, bit5 ⟺ data[5] ≠ 0 holds with ZERO
   exceptions (204/204 AngelineBaker, 65/65 AYWB, ...) — a presence
   flag for the effect byte, not a fret modifier (a fret offset would
   not care whether the writer set bit 5).
4. The offset reading produced implausible frets on five files
   (§15c original, which already counts OON/TWIW; up to 219) — no
   file in the corpus has
   owner ground truth SUPPORTING an offset; one file refutes it.

**Decision: remove the offset globally (no file-shape discriminator
exists that would not invent semantics); keep `data[5]` →
effect2/effect3 attribution (unchanged — the TECHNIQUE_PINS counts
stand); the bit5 flag itself stays UNATTRIBUTED and rides the
`v2-note-flags` extras (detail `typeBit5: true`, raw span hex-exact —
IR-1); the per-file warning is reworded to the amended posture (the
flag is carried, frets are as-written). The v3 fret-cap migration
DROP population (§16b) becomes empty — v2 frets are `lower5 - 1` ≤
24 by construction; the serializer filter stays as the
representability guard.**

**Corpus impact (decoded frets changed):** 998 bit5 notes across 10
Family B files — Ban-LeaningEverlastingArmsBU 222, Ban-AngelineBaker-
Bas 204, Ban-BattleHymnRepublic-Mel 202, Ban-AmazingGrace 124,
wildwoodflower 101, AYWB 65, Man-NoPower 60, Arkansas Traveler 10,
OON 6, TWIW 4. For the five files whose offset frets were
implausible (§15c original, which already counts OON/TWIW) the change
is
implausible→plausible; for the Ban-*/AYWB files the change follows the
one owner-verified reading (same lesson-pack writer signature: bit5 ⟺
data[5] ≠ 0, data[5] ∈ small effect-code range). Nobody Knows You and
tab-dooley carry zero bit5 notes — untouched. Golden updates in the
same commit: v2-golden Man-NoPower (warning substring + detail key),
serializer-roundtrip wildwoodflower (the 101-note drop pin inverts to
a no-drop pin — the notes now survive the migration), plus the new
AngelineBaker measure-1 pins (owner reading + measure split + capo
annotation).

**Open verification item (owner-dependent, P0.2b pattern) — CLOSED
by §23 (2026-12-26 owner report):** the owner's measure-1 reading
names the hammer-on but is SILENT on the data[5]-derived glyphs
(let-ring on c6/c4/c7, rasgueado on c0/c1). We keep the §12
attribution (evidence 2/3 above + the pinned TECHNIQUE_PINS)
and record the silence: if the owner's TablEdit shows NO glyphs
there, the data[5] → effect2/3 attribution for the Ban-*/AYWB writer
dialect is wrong too and this amendment grows a second half. Until
then the attribution stands (clean-room rule: do not invent — and do
not un-invent on silence alone).

**CLOSURE (§23, 2026-12-26): the owner reported — TablEdit shows NO
techniques on Ban-AngelineBaker-Bas ("Let ring"/"Slap" in our app,
none in TablEdit). The second half arrived: the data[5] → effect2/3
attribution is RETRACTED for the Ban-\*/AYWB dialect, and the byte
evidence (bit5 ⟺ data[5]≠0 gating, string/beat-locked populations)
extends the retraction to ALL v2 files. AMENDED (§23f, owner cross-
check answer, same day): the data[5] half of the closure STANDS (the
owner's answer: no ghost notes/let rings/slap in TablEdit — confirmed
absent); the data[4] half is SUPERSEDED — the owner's TablEdit DOES
show hammer-ons, pull-offs, a slide (4→2) and a brush, so data[4] is
the GESTURE byte: {0x01,0x02,0x03,0x05} = hammer-on/pull-off/slide/
brush attribute (the non-gesture data[4] values ride unattributed).
Full record + histograms + periodicity finding: §23; the amendment:
§23f.**

**Capo posture (FR-8.1.4 / §11):** carried as ANNOTATION, no pitch
shift — `instrument.capo` = 2 on track 0 (the block byte; the probe's
"capo decodes as null" claim looked at the wrong layer —
`DecodedTrack` has no capo field, it rides `instrument.capo`), frets
stay as-written, and the tuning formula (`96 − byte − capo`) already
stores TRUE open pitches ([48,55,59,62,67] = the "Drop C" prose:
Open G with the 4th string dropped D3→C3). Pinned in v2-golden.

### 15d. Family A preamble residual — current understanding (deferred)

Bytes 0..56, scanned across all 12 Family A files this round:

- Decoded/pinned: byte 3 = major version (3 everywhere); bytes 6-7 =
  LE16 initial BPM; bytes 8-11 = chorus/reverb (zero in corpus);
  bytes 16-23 = zero (validated); bytes 28-29 = `01 03` marker
  (consistent in all 12 files); byte 5 = 0xa1/0xb1/0xa3 variants;
  byte 0 ∈ {0, 8, 16}; byte 2 ∈ {5, 3, 1}.
- The §2 "candidate = track/offset table" hypothesis is RESOLVED as
  NOT the preamble: the @64 LE32 table is the section-offset table
  (§12, fully decoded: text fields/metadata strings/text events/chord
  definitions/measures/tracks/print metadata/reading list/url/
  copyright; 0 = absent).
- Remaining residual: bytes 0-2, 4-5, 12-15, 24-27, 30-55 (plus
  Blackberry's stray bytes 12=1, 32=2). No decode-relevant field lives
  there — every pinned field is accounted for above — so the residual
  is inert for import/export. Preserved losslessly in the `v3-preamble`
  extras entry with the decoded-field detail + a "do not invent
  semantics" comment. Pin path if ever needed: owner TablEdit
  cross-check, same treatment as the other owner-dependent items.

### 15e. P0.2d writer attribution — corpus-scan status (open, non-blocking)

What the P2.6 scan adds to the attribution picture:

- Family A = 6 `tbed` + 2 `debt` files. The debt writer differs in
  output content, not structure: it emits component type `0x3e` (215
  instances in "There Is Power", 0 in the tbed files) — a type the
  reference reader rejects outright (our parser extras-bags it per
  IR-1). Both debt files open in owner TablEdit v3.05 a1 with no
  repair prompts (§13) → "legacy writer variant" reading stands;
  export target = `tbed` pinned (§6).
- Family B = 12 files, zero magic hits (§1). Lesson-pack arrangers
  (third-party lesson-pack arrangers) + v2 quirks (§15b/§15c)
  plus one 9/8 signature (Ban-AmazingGrace). Tunefox-vs-TablEdit-version
  attribution stays open; owner reference exports remain the nice-to-have
  input. Non-blocking per 04 Q2.

### 15f. Other P2.6 pins, decisions, and residuals

- **Tie bits — PROVISIONAL mapping.** No tie flags exist anywhere in
  the corpus (b6 bit 5 is zero in all 12 Family A files), and the
  reference collapses both directions into one `tiedNote` flag, so
  nothing pins starts-vs-stops. Parser mapping (b6 bit 5 set):
  bit 1 clear → `tie.starts`, bit 1 set → `tie.stops`; bit 5 clear +
  bit 1 set → anomaly → extras. The synthetic fixture exercises both
  directions (decode plumbing pinned); the musical direction needs
  owner ground truth (new owner-dependent item, P0.2b pattern).
  Reference observation recorded: TuxGuitar treats dynamic PPP as
  "tied" — not imported (the model keeps dynamics and ties separate).
- **Bend magnitude — not in the component record.** b2 is zero across
  the whole corpus and the reference maps effect1=Bend to a fixed
  curve, so `NoteEffect.value` stays unset on import. The §11
  vocabulary (1/4, 1/2, 3/4, 1 whole-tone fractions) awaits P3.2 owner
  ground truth on where TablEdit stores magnitudes.
- **Key signatures decode.** The v3 per-measure key byte is a signed
  count (+ sharps, − flats — reference comment) → circle-of-fifths
  names; corpus: leaning + mountain_music = +1 (G), matching their
  known keys. 0 = no key → no KeySignature event (never fabricate
  "C"; 03 FR-3.1.2). Family B carries no key field (prose only).
- **4-string GDAE ambiguity.** The "Mandolin Solo" tracks in
  Man-NoPower / WhenTheRoll / tab-dooley carry GDAE 4-string tuning =
  an exact match of the banjo `gdae-4-string` preset → they resolve to
  `banjo` (FR-8.1.2: the registry keys on pitch-strings, not labels)
  with a name-mismatch warning. A mandolin 4-string preset would
  resolve the ambiguity — registry decision, non-blocking.
- **Track-name fallback.** Empty names in the file (Desperado,
  gt-banjo, gt-stringmap, tab-dooley track 0) become `Track <n>` +
  warning — validate.ts rejects empty track names; the file's emptiness
  is preserved in the warnings list.
- **Percussion tracks (v2 type 98).** NKY/OON/TWIW carry them:
  preserved as `v2-percussion-track` + per-note `v2-percussion-note`
  extras (IR-2), NOT in the model (03 InstrumentRef is fretted-only).
  Oracle note-count parity: model notes + percussion extras = oracle
  total for all three files.
- **Rest components (0x33).** Decoded into the model as fret −1 notes
  (mountain_music ×10). Their location string field is unreliable
  (corpus rests carry out-of-range string indices; rests ignore
  strings anyway — §13 uniform behavior).
- **Duration enums 16/17.** The reference table has 16 (dotted
  64th) + 17 (32nd triplet); the P1-pinned model table omits them
  (`duration.test.ts` pins 16 → undefined). The parser IR-3-errors on
  them (all-or-nothing; the model table is the contract). No corpus
  instance. Extending the table = owner decision + test update.
- **Oracle diff result (P2.6 round) — CORRECTED at the P2.6 review
  (2026-12-21).** The original entry over-claimed; corrected scope +
  methodology below (numbers re-verified byte-by-byte during the
  review pass).
  - The §10 measure-boundary normalization is NOT a gt-stringmap-only
    curiosity: it moves **57 note records across seven files** —
    WhenTheRoll 22, Glory 13, unclouded_day 12, There Is Power 5,
    Desperado 3, leaning 1, gt-stringmap 1. A boundary component is one
    whose location lands exactly on a measure boundary
    (`loc === whole(measure)`): the reference's `<= 0` test keeps it in
    the previous measure at the out-of-range end position, we roll it
    into the next measure at position 0. Non-note components land on
    boundaries too (78 more across five files — text events, chords, a
    drum change, the debt 0x3e population), but they ride extras and
    never become model notes. Family B is unaffected — neither v2
    reader has a measure-boundary branch (plain floor arithmetic).
  - "23/24 note-for-note identical" only holds if the diff harness
    normalized measure boundaries on BOTH sides before comparing. It
    cannot hold as originally written: the reference reader at upstream
    ba2ceff still uses the previous-measure `<= 0` test (re-verified at
    that commit — `js/tef-parser.js` positionFromLocation), so a raw
    dump diff shows the 57 notes as deltas in all seven files. And with
    both-sides normalization, gt-stringmap rec1 is not a delta at all —
    the original "23/24 + two deltas" entry is internally inconsistent
    either way. The harness was ad-hoc (the oracle is not vendored per
    the clean-room decision; nothing was committed), so the parity
    claim as recorded is not reproducible from the repo. Restoring it
    requires a committed harness + a re-run; until then, treat corpus
    note-parity as UNVERIFIED.
  - STRUCK: "the current reference reader agrees with the
    normalization" — ba2ceff HEAD disagrees (previous-measure `<= 0`).
    Whether any current reader (TuxGuitar / tunefox / TablEdit) agrees
    is unverifiable here: P0.2g is deferred by the owner (§13).
  - The normalization itself STANDS, unchanged — its justification is
    §10's owner ground truth (rec1 was entered as measure 2 beat 1),
    not reference agreement. Only the reporting changed.
  - Still-intentional delta (unchanged): TremDiveReturn (effect2 code 6) — outside the v1 model vocabulary → extras bag instead of
    attribution.
- **v2 tsSize is fixed at the header time signature.** Position
  decoding uses one `tsSize` (256 units per 4/4, scaled by the header
  signature @202/@204) for the whole song — reference-faithful: the
  reference tef2 reader also fixes tsSize from the initial signature
  (upstream ba2ceff, `js/tef2-parser.js`; re-verified 2026-12-21).
  The reference's model output additionally rescales
  `positionInMeasure` per measure against each measure's signature
  (type-27 components forward-fill the per-measure signature list);
  we skip the rescale — the model is position-free within a measure
  and the rescale is monotonic, so note order is identical (see
  document-builder module doc). A divergence would only appear in a
  song that changes signature mid-song: ZERO corpus instances (no
  Family B file carries a type-27 component — scan re-verified this
  review pass; Ban-AmazingGrace's 9/8 is the header signature). A
  mid-song signature change in the wild is uncharted territory:
  neither reader nor owner ground truth pins how the writer lays
  locations out across the change.
- **Encoding (IR-5).** UTF-8 strict with latin-1 fallback per string;
  the file-level report downgrades to latin-1 only if a string fails
  UTF-8. Whole corpus decodes as UTF-8 (ASCII-era files).
- **Family B tuning formula — evidence for `96 − byte − capo` in BOTH
  families.** §12 records the reference tef2 model as `96 − byte` with
  no capo term (capo applied separately as a track offset in the
  TuxGuitar model). The BYTE ENCODING is capo-inflated in both
  families regardless: Man-NoPower's capo-3 "Guitar Rhythm" track
  (bytes `29 34 38 43 48 53`) decodes to standard E `[40,45,50,55,59,64]`
  only with the capo term (96−byte = standard + 3 semitones); the
  Ban-AngelineBaker capo-2 banjo ("Drop C" prose) and Drop-D guitar
  tracks are consistent too. The parser therefore uses
  `96 − byte − capo` for both families (model stores true open
  pitches; capo stays a separate annotation per §11 as-written
  convention). The TuxGuitar-internal difference §12 describes does
  not touch the model.

## 16. P2.7 serializer round (2026-12-21) — clean-room v3 writer + residual ledger

The serializer (`src/core/tef/serializer.ts` + `placement.ts` +
`reemit.ts` + `string-index.ts` + `export-bundle.ts`) landed this
round, clean-room per the 2026-12-20 license decision (§13): written
from the §2/§10/§12 layout + the P2.6 reader, no vendor code. Export
target = `tbed` (the §6 pin). This section records the reemit
decision, the v2→v3 migration ledger, the parser fixes the round
surfaced, and the residuals.

### 16a. The reemit decision (task-decided; hinted per extras kind)

**Decision: extras spans carry a reemit hint; where BOTH strategies
are valid — content regenerable from the model AND the raw span
available — the serializer prefers MODEL REGENERATION over
span-splicing.** Rationale: the document is the contract, not the
source file. An edited note must export as edited, never as stale
source bytes; splicing the raw span would resurrect the pre-edit
record. Spans contribute only what the model cannot regenerate (the
unmodeled bytes themselves), merged field-by-field into the
regenerated record. Spans that cannot be placed at all (stale
positions, unencodable v2 constructs) are CARRIED in the serialize
result (`carriedExtras`, hex-exact) + warned — IR-1 spirit: preserve,
never lose silently. The hint table is codified in `reemit.ts`
(`REEMIT_STRATEGY`); strategy vocabulary: `regenerate` / `splice` /
`merge` / `migrate` / `carry` / `drop`.

Merge matching (model note ↔ span): by (track, measure, recorded
position) + field equality (fret/duration/dynamics/effect/tie, via
`describeNoteSpan` — the serializer re-decodes the span the way the
parser would); fallback to field equality anywhere in the measure
(gapped sources); unmatched entries carry + warn. Merged record
bytes: model-owned fields win (fret+1 type, b0 duration/dynamics,
tie bits, effect slot), span contributes the unmodeled bytes
(type bits 5-7, b1 attributes/alterations, b2, b4, b5, b6 non-tie
bits, unattributed effect codes). Effect-slot reconstruction: the
model effect keeps its source slot when the span's code still maps to
it; a moved/edited effect writes its native slot and clears stale
codes that would hijack attribution on re-import; a removed effect
clears its source slot (no resurrection).

### 16b. v2→v3 migration ledger (Family B inputs export as v3 — §6 pin)

| v2 construct                                                                     | Decision                                  | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| text section entries                                                             | MIGRATE                                   | v3 text-events layout is decoded (LE16 count + short strings) — re-encode bodies; unreferenced (v2 text carries no position) + warned                                                                                                                                                                                                                                                                                                                                                                          |
| notes blob                                                                       | MIGRATE                                   | → v3 metadata notes string; NUL-truncated at decode (see 16d)                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| track fields                                                                     | MIGRATE + CARRY                           | midi/pan/volume land at their decoded v3 positions (block[8..11]/[17]/[18]); the unattributed type/flags bytes additionally ride as carry                                                                                                                                                                                                                                                                                                                                                                      |
| time-signature-change                                                            | DROP                                      | redundant — the model carries it (timeSignatures); re-emitting would double-report. Zero corpus instances                                                                                                                                                                                                                                                                                                                                                                                                      |
| note flags (data[4]/data[5] bytes, type-bit-5)                                   | CARRY (gestures: NATIVE re-encode) — §23f | data[5] + non-gesture data[4] + bit5: no v3 slot without inventing semantics — §23 (2026-12-26): the data[5] effect-slot reading was a v3 projection, retracted; the raw bytes ride hex-exact (§15b/§15c posture extended). AMENDED (§23f, owner cross-check answer): the data[4] GESTURE values {1,2,3,5} = hammer-on/pull-off/slide/brush attribute on the model and re-encode V3-NATIVE through the effect1 slot (the vocabulary has all four) — they never ride the carry; the unattributed remainder does |
| percussion track/notes/section                                                   | CARRY                                     | IR-2: outside the fretted model; v3 has no decoded percussion structure                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| repeats / repeat-endings                                                         | CARRY                                     | no decoded v3 counterpart (0xb7 ending is a semantic guess — clean-room rule: do not invent)                                                                                                                                                                                                                                                                                                                                                                                                                   |
| chords / chord definitions                                                       | CARRY                                     | chord decode is P3.3 (04 Q4); the v3 chord-def layout is not decoded either — no lossless re-encode                                                                                                                                                                                                                                                                                                                                                                                                            |
| scale diagrams / special-syncopation / voice-drum-crescendo / unknown components | CARRY                                     | v2-encoded bytes cannot be re-spliced into a v3 stream (the parser would misread them)                                                                                                                                                                                                                                                                                                                                                                                                                         |
| notes with fret > 24                                                             | DROP + CARRY                              | the v3 type byte caps fret at 24 ((type & 0x1f) − 1); the type-bit-5 population (§15c) — dropped notes consume NO grid slot (export stays idempotent), raw bytes ride the carried v2-note-flags extras, warned. AMENDMENT 2026-12-24: the §15c offset removal empties this population (v2 frets are lower5−1 ≤ 24); the rule stays as the representability guard                                                                                                                                               |

### 16c. Layout constants pinned by the writer (corpus-verified 2026-12-21)

Scanned across all 12 Family A files + the gt fixtures:

- Preamble canonical (gt pattern): `00 00 05 03 a1 00` + LE16 BPM +
  zeros; marker `01 03` @28-29 (every file). Debt files vary bytes
  0/2/4 (0/8/16, 5/3/1, a1/b1/a3) — A→v3 export MERGES the source
  preamble (residual bytes preserved, BPM field from the model);
  new-song/B→v3 exports write the canonical pattern.
- Header residual @144-255: constants @202-205 (LE16 4 + `04 0a`) +
  LE16 2 @230-231 (every file; unattributed — canonical value for
  new exports, source span merged for A→v3).
- Measures block: per-measure size 8 (every file): flags=0,
  reserved=0, key byte, 0x40, denominator, numerator, 2 pad zeros.
  Key byte 0 = no key (never fabricated, 03 FR-3.1.2); runs of equal
  non-zero bytes expand back from the model's KeySignature events.
- Track block: 68 bytes (every file): stringCount@0, MIDI LE32@8,
  capo@12, tuning@20 (tab-line order, `96 − pitch − capo`), name@32
  NUL-terminated; non-model bytes ([1..7], [13..19], post-tuning
  slack, post-name second-string annotations like WhenTheRoll's
  "in GDAE") merged from the source span when the name length is
  unchanged, else canonical zeros + warn.
- Print metadata: footerLen + reserved(1) + footer + 2×128 page
  headers (corpus: footerLen 224); canonical minimal (empty footer +
  zero headers) for new/B→v3 exports; an EMPTY source footer span is
  treated as the canonical case (idempotency).
- Section table @64-143: 20 LE32 slots — @64..80 the five metadata
  strings in write order (title, author, comments, notes, lyrics —
  corpus-verified 2026-12-21 against WhenTheRoll; the @64 slot doubles
  as textFieldsStart because the title is the first string, always at
  256), @84 text events, @88 chord definitions, @92 measures, @96
  tracks, @100 print, @128 reading list, @132 url, @140 copyright
  (0 = absent); @104-124/@136 unattributed, zero in every corpus
  file. The writer REGENERATES the table (offsets shift with the new
  layout — the source `v3-section-table` extras entry is redundant and
  dropped); the five metadata slots derive from the NAMED fields, never
  a positional slice (url/copyright shift the write order — review
  fix, §16d).
- Component stream order on export: model notes/rests (voice order),
  then tempo-change records, then spliced component spans (bag order
  = original stream order), then the LE32 −1 footer.

### 16d. Defects the serializer round surfaced (parser fixes + serializer review fixes)

**Parser fixes (landed pre-serializer, e348d81):**

- **Reading-list extras spans were lossy.** The P2.6 capture stopped
  at the entry name's NUL; the padding up to the declared entry size
  was lost. A serializer re-emitting those spans misaligns the whole
  section (Blackberry Blossom caught it: 5-byte spans vs 32-byte
  entries). Fixed: the span now covers the full declared entry.
- **v2 notes blob NUL padding.** The blob decode included the trailing
  NUL(s); the v3 short-string reader stops at the first NUL anyway, so
  the padding is unrepresentable. Fixed: truncate at the first NUL at
  decode (same precedent as the track-name handling); the raw span in
  the extras bag is still lossless.
- **Section-table detail labels were off by one slot** (diagnostic;
  surfaced by the review fix below). The parser labelled @68
  'titleString', @72 'authorString', … — the corpus proves @64 IS the
  title (@64..80 = title/author/comments/notes/lyrics). The labels
  feed only the `v3-section-table` extras detail; corrected.

**Serializer defects caught in the P2.7 review (each demonstrated by
the reviewer, each fixed with a pinning test):**

1. **url/copyright orphaned the lyrics slot.** The five metadata
   section-table slots were a positional `slice(0, 5)` of the write
   order; with url/copyright present, @80 pointed at url and lyrics
   got no slot. The round-trip hides it (the parser reads metadata
   sequentially); the ER-1 oracle TablEdit reads via the table — it
   would not forgive. Fixed: the slots derive from the NAMED fields
   (title/author/comments/notes/lyrics), never a positional slice.
2. **NUL inside a track name truncated silently.** The track block is
   NUL-terminated like every short string, but buildTrackBlock never
   ran the NUL guard — "Bad\u0000Name" serialized + re-imported as
   "Bad". Fixed: assertNoNul on the track name.
3. **The footer length byte wrapped above 255.** `Uint8Array.of` masks:
   a 300-byte print footer wrote length 44 and the file failed its own
   re-import. Fixed: > 255 throws TefSerializeError (the writer
   contract: a document the format cannot carry is a hard error).
4. **Unassigned v3-track-fields vanished silently.** Deleting a track
   from an imported document left the removed track's fields entry
   neither written, nor carried, nor warned — violating IR-1
   "preserve, never lose silently" (the leaning deletion case pins
   it). Fixed: unmatched entries carry + warn. The equal-count
   alignment now also verifies entry names (an empty file name stays
   positional — the model name is the deterministic fallback), so a
   reordered track list re-aligns by name instead of merging each
   track's fields into the wrong block.

**Review hardening (folded in, same round):** v2-time-signature-change
drops warn once in aggregate (§16e decision); key/TS events past the
last measure throw instead of vanishing; buildTrackBlock imports the
shared `tefToInternalMapper` (the module doc's drift guard, finally
true — the inline copy was byte-identical, which is the point); `hexToBytes`
validates the charset (parseInt would silently yield zero bytes);
`describeNoteSpan` rejects 0x33 structurally; the serializer version
rides `TefSerializeResult`.

**Ledger hygiene:** the serializer-round commit message claimed "999
existing / 105 new" tests — the artifacts say **878 existing / 126
new** (the pre-serializer suite at e348d81 measures 878; the
serializer round's total is 1004). Corrected here; the review commit
carries the right numbers.

### 16e. Residuals (P2.7)

- **Overlap clamping.** Source files may carry overlapping notes in
  one voice (WhenTheRoll m4: 8 notes / 24 sixteenths in a 16-position
  measure; 287 clamped notes corpus-wide). The position-free model
  cannot carry the overlap; overflowing start positions clamp to the
  last grid position (order preserved via the fileOrder tiebreak),
  warned in aggregate. The app's own duration-driven layout (P1.4)
  has the same semantics.
- **Position re-derivation.** Export recomputes positions from
  durations (the model is position-free). Byte-identity with the
  source holds only for duration-consistent sources: gt-guitar /
  gt-guitar-capo re-export BYTE-IDENTICALLY (the strongest ER-1
  signal available without the owner); gapped/overlapped sources
  re-export with shifted positions but equal documents.
- **Dynamics.** Absent dynamics export as the writer default 2 (the
  gt-fixture convention) — re-import yields 2, a documented model
  divergence. Rests carry NO dynamics through the round-trip (the
  P2.6 rest decode reads duration only).
- **Ties.** starts+stops on one note cannot be expressed (provisional
  §15f mapping) — encoded as a stop + warned. The tie-bit anomaly
  (bit 5 clear + bit 1 set, no model tie) does not survive (bits
  cleared); zero corpus instances.
- **Key "C".** Exports as byte 0 (TEF: 0 = no signature) — the event
  does not survive; warned. (Musically correct for C major; 03
  FR-3.1.2.)
- **Track-name fallback normalization.** Source-empty names import as
  "Track N" + warning (P2.6 behavior) and re-export as "Track N" —
  the file differs from the source in that field only; the document
  is equal. Post-name annotation bytes are dropped when the name
  length changes (no stable home) + warned. Track-fields alignment
  limits (review pass): an empty file name cannot be name-verified
  against the fallback and stays positional; a renamed track's entry
  carries + warns instead of merging into the wrong block.
- **v2 time-signature-change drops are now REPORTED.** The §16b DROP
  decision stands (the model's timeSignatures carry the data;
  re-emitting would double-report; zero corpus instances), but the
  drop was silent and untested — it now warns once in aggregate +
  pins via a fabricated-entry test (decision recorded per the review).
- **Track id / connected / masterVolume.** The file carries no track
  id (import mints `tef-track-N`), no connected flag (re-import =
  connected; warned when false), no master volume (warned when set).
- **GM program.** App-created tracks export MIDI program 0 (the
  registry carries no GM field); A→v3 merges the source value, B→v3
  migrates the v2 value. P4 playback may want a registry addition.
- **Fret > 24 in app documents** (non-migration): hard
  TefSerializeError — silent loss is not an option.
- **url/copyright string path**: no corpus instance; unit-tested only.
  **Reading list**: uniform entry size assumed (the parser reads one
  size for the section); divergent sizes carry + warn.
- **Non-4/4 exports** were not part of the ER-1 inventory (all four
  artifacts are 4/4); header constants @202-205 are unattributed —
  a non-4/4 export is untested against TablEdit.
- **House-rule divergence**: 04 names the golden location
  `tests/core/tef/fixtures/`; this repo's convention is co-located
  vitest files + `specs/fixtures/tef-samples/` (numbered specs are
  not editable from this branch). Flagged in the P2.7 report.

### 16f. ER-1 artifact inventory (owner gate PASSED 2026-12-21)

`specs/fixtures/tef-samples/serializer/er1/` holds the four export
artifacts + `ER1-CHECKLIST.md` (steps, spot-checks, known risks):
`er1-family-a-WhenTheRoll.tef`, `er1-family-a-debt-ThereIsPower.tef`
(debt origin → tbed magic), `er1-family-b-tab-dooley.tef` (v2→v3),
`er1-new-song.tef` (ER-3). Golden byte fixtures live in
`serializer/golden/` (regenerate: `TEF_REGENERATE=1 npx vitest run
src/core/tef/serializer-golden.test.ts` — the drift failure IS the
layout-change review). The OWNER runs the TablEdit open at the phase
gate; results record here.

**Result (2026-12-21, phase gate):** the owner opened ALL FOUR
artifacts (er1-family-a-WhenTheRoll.tef,
er1-family-a-debt-ThereIsPower.tef, er1-family-b-tab-dooley.tef,
er1-new-song.tef) in TablEdit v3.05 a1 — all opened WITHOUT repair
prompts. ER-1/RT-3 satisfied with owner evidence; recorded verbatim
in the 06 Phase 2 retrospective (the phase record). No prompt text to
residual-list.

---

## 17. P3.2 techniques round (2026-12-21) — glyph vocabulary, entry UX, round-trip evidence

The P3.2 chunk (06: bends up/down/release, slides, hammer-ons/pull-offs,
tremolo bar, vibrato, harmonics, palm-mute — rendering + TEF effect
mapping both directions, FR-4.x; glyph vocabulary per FR-12.6) landed
this round. Working record of what was decided, what stayed open, and
where the verification material lives.

### 17a. Model + TEF mapping: verified, not rebuilt

The P2.6/P2.7 surfaces already carry the technique vocabulary:
`Note.effect` (03) + the effect1/2/3 model maps (`tables.ts`), the
serializer's effect-slot reconstruction (§16a). This round CONFIRMED
both directions and added evidence:

- **Import:** every technique-bearing corpus file + both synthetic
  fixtures decode with per-technique counts PINNED
  (`corpus-sweep.test.ts` TECHNIQUE_PINS). Measurement-basis note for
  the record: §5's counts are the REFERENCE parser's per-SLOT
  occurrences over the 18 magic-accepted files; the pins are OUR
  per-NOTE attributions over all 20 files (the slide delta
  164+3+12=179 proves the basis difference — do not "reconcile"
  without reading the pin comment).
  **[§23 AMENDMENT (2026-12-26 owner report): the v2 (Family B)
  TECHNIQUE_PINS entries are RETIRED — the §12 effect-slot reading
  was a v3 projection, retracted; TECHNIQUE_PINS is now v3-only and
  the retired v2 BEFORE counts live in corpus-sweep's
  V2_RETIRED_TECHNIQUE_CENSUS. The v3 pins never moved.]
  **[§23f AMENDMENT (2026-12-26 owner cross-check answer): the v2
  GESTURE attributions are RESTORED — data[4] ∈ {1,2,3,5} =
  hammer-on/pull-off/slide/brush (the owner's TablEdit shows those
  four families in the report file); the restored counts live in
  corpus-sweep's V2_GESTURE_CENSUS + technique-roundtrip's
  V2_CARRY_FILES. The data[5]-derived attributions stay retired
  (the answer confirms: no ghost notes/let rings/slap). The v3 pins
  never moved.]**
- **Export→re-import:** per-technique count preservation on every
  technique-bearing sample + unknown-effect preservation
  (`technique-roundtrip.test.ts`): v3 keeps unattributed codes IN the
  file (merged records), v2 carries them hex-exact in carriedExtras
  (§16b CARRY) + warns. IR-1/IR-2 evidence for the exit criterion.
- **Export-survival evidence — what each round-trip row actually
  proves (review honesty pass):** the Man-NoPower row is
  import-decode + IR-1 evidence, NOT export survival. Its technique
  population IS the §15c type-bit-5 notes (fret > 24, max 135): 36 of
  its 37 effect notes (the exception is the fret-3 brush), and those
  export-DROP (warned) + ride the carried v2-note-flags extras
  (§16b DROP + CARRY) — the row's expected counts are taken on the
  migration-normalized document (the test file's header caveat).
  The export-survival evidence is WhenTheRoll + tab-dooley + both
  synthetic fixtures: every technique note there sits at fret ≤ 24
  (max 12 / 12 / 7) and re-appears as a v3 note.
  (AMENDMENT 2026-12-24, §15c: the offset removal retires this
  paragraph's premise — Man-NoPower's technique notes now decode at
  fret ≤ 24 and DO survive export; the migration normalization is a
  no-op on the corpus. The row remains import-decode + IR-1 evidence
  either way; WhenTheRoll + tab-dooley + synthetics stay the pinned
  export-survival evidence.)
- **Bend magnitude:** unchanged from the §15f residual — TEF component
  records carry none (b2 zero corpus-wide); imported bends arrive
  `value`-undefined. The round adds the recorded convention + the
  divergence REPORT (see 17c).

### 17b. Glyph vocabulary decisions (judgment calls, FR-12.6 gaps)

FR-12.6 pins h/p arcs, slide line+head+letter, bend contour+ratio,
release down-arrow+fraction, vibrato ∼, harmonics <n>, palm-mute above
the staff. Gaps filled this round (documented, not invented):

- **Tremolo bar:** FR-4.2 names the technique, FR-12.6 pins NO glyph.
  Implemented as a double-headed vertical arrow in the technique band
  (the bar goes up AND down). Owner question OQ-1 below.
- **Effects outside FR-4.x** (dead-note, let-ring, staccato,
  ghost-note, tap, roll, brush, choke, slap, rasgueado): NO glyph —
  FR-12.6 pins no mark and inventing notation is out of bounds. They
  round-trip through the model regardless; the menu does not offer
  them (entry is scoped to the FR-4.x vocabulary per the task brief).
  Owner question OQ-2 below.
- **Slide "flat line":** read as STRAIGHT (not curved): same-string
  slides are horizontal; cross-string slides get the straight connector
  the notation needs (arrow head at the target end).
- **h/p/s join direction:** the TEF effect rides the TARGET note, so
  the join runs from the measure's PREVIOUS note to the effect-carrying
  note; no joinable predecessor (first note / after a rest) degrades to
  a letter-only marker. Assumption recorded — if TablEdit attaches the
  effect to the ORIGIN note instead, the arc direction flips (letters
  still identify the technique). Owner verification path: OQ-3.
- **Bend stroke:** rises from the note's string line THROUGH the lines
  above into the band (TablEdit-style column mark); the release is the
  compact down-arrow event glyph (§11: "a down-pointing arrow plus the
  fraction of how far down") — a bend glyph never carries a return
  path (FR-4.1).
- **Technique band:** the layout reserves 20px between the ruler strip
  and the staff top on EVERY system (`TECHNIQUE_ZONE_TOP_PX`); band
  glyphs live inside it. Measure numbers keep their P1 ruler-relative
  position (above the band). Without the reservation the glyphs collide
  with the ruler ticks; beams/stems keep the space below (FR-12.5.1).

### 17c. Bend magnitude — the open item (owner questions)

§11 records the CONVENTION (magnitudes are fractions in whole-tone
units; the printed vocabulary is 1/4, 1/2, 3/4, 1; the release carries
its own fraction) but §15f records that the component record carries
NO magnitude (b2 zero corpus-wide; the reference maps effect1=Bend to a
fixed curve). Implementation follows the recorded convention:

- Model: `NoteEffect.value` optional (fraction of a whole tone);
  `BEND_MAGNITUDE_VOCABULARY` pins the §11 labels; the UI offers the
  vocabulary + a direction-only entry.
- Import: `value` stays undefined (never invented).
- Glyph: ratio label when a vocabulary value is present; direction-only
  otherwise.
- Export: the magnitude cannot be written — the serializer warns once
  in aggregate (never lose silently); re-import yields direction-only.

**Owner questions (collected for the owner — the pin path):**

- OQ-1 (tremolo bar): FR-12.6 pins no tremolo-bar glyph. What mark does
  TablEdit v3.05 a1 draw for effect1 code 11 (Tremolo / tremolo bar),
  and in which view (tab vs staff)? The double-headed arrow is a
  placeholder vocabulary.
- OQ-2 (unpinned effects): what marks does TablEdit draw for dead
  notes, let-ring, staccato, ghost notes, tap, roll, brush, choke,
  slap, rasgueado in TAB view? (The corpus uses them heavily —
  dead-note ×281, let-ring ×832 per the P3.2 pins.) Today they
  round-trip silently with no visual.
- OQ-3 (bend magnitude storage): where does TablEdit store a bend's
  magnitude in the .tef? Candidate checks the owner can run: enter a
  1/2 bend + a 1/2 release on two notes in TablEdit, export, and diff
  the component records against the same song without bends (b2? a
  separate bend-event structure? a text field?). §15f's "b2 is zero
  corpus-wide" says the corpus never exercised magnitudes — not that
  the field cannot exist.
- OQ-4 (FR-4.1 "bends (up/down)"): our reading — "up" = the bend
  glyph, "down" = the release (down arrow), per §11 TablEdit parity
  ("one bend does not go up and back down"). If TablEdit has a true
  DOWNWARD bend (pre-bend release to a lower target) as a distinct
  construct, its TEF encoding is unknown (no corpus instance, no
  effect1 code observed) — needs the owner's TablEdit to pin.
- OQ-5 (h/p/s attach side): confirm the effect rides the target note
  (17b) — a TablEdit-entered hammer-on between two notes, exported and
  decoded, shows which record carries effect1=1/2.

### 17d. Entry UX + residuals

- Entry: the P1.6 disabled "Technique…" slot is live — Technique ▸
  submenu with the FR-4.x vocabulary + Bend ▸ / Release ▸ magnitude
  submenus (§11) + Remove technique (condition-disabled on plain
  notes). ContextMenu's single "first submenu wins" flag became a
  submenu PATH stack (two levels deep now). NO keyboard shortcuts:
  05 pins none for techniques (the mockup's Technique row carries no
  shortcut key) — recorded per the task brief.
- P1 demo script drift fix: `tools/demos/p1-walkthrough.mjs` duplicated
  the IDB schema at dbVersion 1 while idb.ts moved to v2 in P2.4 —
  `demo:p1` was broken (VersionError) since then; synced this round.
- Residuals carried (unchanged, documented): the P2.6 beam-beat-straddle
  grouping limitation (paths.ts computeBeamPlans comment); ties crossing
  a system break are not drawn (ties.ts); ContextMenu flyout positioning
  stays a P3 polish item (submenus render in-menu). New corners: a
  triplet note carrying a link technique with no joinable predecessor
  stacks the "3" and the fallback letter (musically nonsensical input,
  legible output — techniques.ts module doc); a tie arc and a technique
  glyph on the same top-line note share the band (rare, documented).

## 18. P3.3 chords round (2026-12-21) — chord decode catalog, model mapping, residuals

The P3.3 chunk (06: chord symbols at beat positions — FR-11.1/FR-12.7.3;
built-in diagram library — FR-11.2/FR-12.3.1; TEF chord encoding —
FR-11.4/04 Q4) landed this round. This section records the decode the
P2.6 parser left as a P3.3 target (§15a/§16b: chord defs/components rode
extras because "the v3 chord-def layout is not decoded either"), the
model mapping, and the residuals. Clean-room discipline as usual: the
decode was driven by corpus bytes + the probe tool
(`tools/tef-probe/chord-scan.mjs`); the reference oracles (tef-viewer)
SKIP chord internals entirely (v3: `skipChordDefinitions`; v2:
`skip(32)` per chord), so nothing here is oracle-derived.

### 18a. The decode (corpus-verified)

**Chord definition record — 36 bytes (v3), 32 bytes (v2).** Both families
share the field layout; v3 adds a 4-byte zero tail:

| Offset | Field       | Evidence                                                                                                |
| ------ | ----------- | ------------------------------------------------------------------------------------------------------- |
| 0..13  | fret string | 14 per-string frets, tab-line order (string 1 first — §8/§10); 0xff = unused string                     |
| 14..29 | name        | NUL-terminated chord name in a 16-byte field; trailing bytes after the NUL are writer residue (see 18d) |
| 30..31 | pad         | `00 01` in every v3 corpus file + the clean v2 files; variable in NKY/OON/TWIW (unattributed — 18d)     |
| 32..35 | zero tail   | v3 only; zero in every corpus v3 file                                                                   |

The section prefix (v3) is LE16 structSize (36 in every corpus file) +
LE16 count; records follow contiguously. v2 has no prefix — the section
is exactly `chordsCount` (header @236) × 32 bytes, positioned by the
section walk (repeats → texts → percussion → **chords** → rhythms →
notes blob → tracks; walk verified against the notes-blob + track-block
decode on NKY/OON/TWIW/Are You Washed).

**The fret string is real shape data, musically verified.** unclouded_day
and leaning (banjo Open G, gDGBD; 4 non-drone strings D4 B3 G3 D3 in tab
order): G = `00 00 00 00` (all open = G major ✓), C = `02 01 00 02`
(E4 C4 G3 E3 = C-E-G ✓), D = `04 03 02 04` (F#4 D4 A3 F#3 = D-F#-A ✓),
Em = `02 00 00 02` (E-B-G ✓), Am = `02 01 02 02` (E-C-A ✓), A =
`02 02 02 02` (E-C#-A ✓), A7 = `05 02 02 02` (G-C#-A-E = A7 ✓).
Blackberry (same tuning): C/D7/Em decode the same way — D7 = `00 01 02 00`
(D-C-A-D: a D7 voicing WITHOUT the third, common in banjo voicings; the
name is the name, bytes are bytes). NKY def 0/1 decode as clean guitar
voicings in tab order [e,B,G,D,A,E] (def 0 = E7 shape, def 1 = C shape —
interpretive, recorded not applied). There Is Power / Are You Washed /
Glory (banjo hymn packs): every fret string is 0xff — NAME-ONLY defs
(the writer emits no shape data); this is corpus precedent for
name-only definitions, which the app's own export also writes.

**Chord components.** v3: type 0x35, payload b0..b1 = LE16 reference
index into the chord-defs section, b2..b6 = 0 in every corpus component
(112 components across 4 files — zero tails verified). location decodes
exactly like note locations (§10; measure-boundary normalization applies).
v2: 6-byte component, type lower5 = 28 (0x1c) with bit 5 CLEAR
(bit 5 set = scale diagram — a different kind), data[3] = the
chord-def index; data[4]/data[5] = 0 in every corpus component except
ONE per file in NKY (component 34: data[5] = 0xf5) and OON (component
16: data[5] = 0x11) — unattributed, treated as unknown constructs
(18c). The component's location string field anchors the chord glyph to
a string (→ track via the §12 split): NKY strings 5/6 (guitar + the
"Chords/Timing" track), TWIW strings 6/17, leaning strings 0/9 (both
tracks carry chord lines), unclouded_day strings 0/4/5/8/9, There Is
Power string 4 (drone), Are You Washed string 4 (drone).

**Corpus inventory (the P3.3 verification material):**

| File                     | Family | defs (named)  | chord comps | decode outcome                    |
| ------------------------ | ------ | ------------- | ----------- | --------------------------------- |
| Blackberry Blossom-1     | v3     | 7 (all named) | 7           | 7 events + defs section           |
| leaning_on_the_...arms   | v3     | 7 (all named) | 34          | 34 events (2 tracks' chord lines) |
| unclouded_day            | v3     | 4 (all named) | 55          | 55 events (3 tracks)              |
| There Is Power (debt)    | v3     | 3 (all named) | 16          | 16 events                         |
| Glory To His Name (debt) | v3     | 1 (unnamed)   | 0           | defs only, no events              |
| Are You Washed...        | v2     | 3 (all named) | 17          | 17 events + v2→v3 defs migration  |
| Nobody Knows You         | v2     | 68 (0 named)  | 87          | 0 events; 86 carry + 1 unknown    |
| Out Of Nowhere           | v2     | 89 (0 named)  | 140         | 0 events; 139 carry + 1 unknown   |
| The World Is Waiting     | v2     | 138 (1: A9)   | 272         | 1 event (A9, m82) + 271 carry     |
| synthetic-techniques-v2  | v2     | 1 (Am)        | 1           | 1 event + defs migration          |

The unnamed-def populations (NKY/OON/TWIW — lesson-pack arrangers
encoding diagram shapes without names) are the reason the model keeps
`ChordEvent.symbol` non-empty-enforced (validate.ts): a component
referencing an unnamed def does NOT become an event — it rides the
carry path (18c). TWIW's "Chord Diagrams for 1st Guitar (ms. 1 - 38)"
prose (§4) is a text entry, not chord data — unchanged.

### 18b. Model mapping (P3.3 deltas to 03 — reported, not edited)

- `ChordEvent` gains `position` (sixteenth-grid index within the measure
  — the v3 native grid; FR-11.1 beat position, FR-12.7.3 centering
  anchor) + optional `trackId` (the chord line's track — TEF anchors
  components to a string, which resolves to a track; 03 keeps the list
  document-level). Absent trackId = song-wide (renders on every track
  view).
- NEW `ChordDefinition { name, frets? }` on `TabDocument.chordDefinitions`
  — the source file's def catalog (name + per-string frets, null =
  unused). NOT in 03 — a reported delta; the built-in FR-11.2 library
  is a separate render asset, not this.
- v2 chord positions snap to the sixteenth grid: pos16 = pos256 ×
  positionsPerMeasure / tsSize (= pos256/16 — both grids scale by
  num/den), rounded, clamped to the measure. Judgment call: the v3
  location encoding cannot carry finer positions, and chord symbols are
  visually beat-quantized anyway. NKY/OON/TWIW's off-16th positions
  (40, 88, 124, 244, 252…) only matter if their defs were named — they
  aren't, so no corpus event snaps; the path is exercised by the
  synthetic fixture.
- Export string anchor: the model does not carry the source string
  (encoding detail — the chord renders above the staff regardless); the
  serializer re-derives it deterministically (the event's track's first
  string; track 0 base when no trackId). Document-equal re-derivation,
  §16e precedent.

### 18c. Re-emit decisions (P3.3 amendments to §16a/§16b)

- v3 chord-defs section: REGENERATE from `chordDefinitions` (was: splice
  verbatim). Per-record merge: the name field's post-NUL residue bytes
  are span-contributed (Blackberry's defs prove TablEdit's own writer
  emits them — a v3 file with name residue is corpus-legal); the pad
  writes the corpus-attested v3 value `00 01`. Unreferenced defs stay
  (TWIW ships 4 — legal). App-created chord symbols with no def get a
  NAME-ONLY def appended (all-0xff fret string — the Glory/There Is
  Power/Are You Washed pattern), in first-event order (deterministic).
- v3 0x35 components: REGENERATE from decoded events (was: splice).
  Matched extras entries (by measure + position + symbol) are consumed,
  never spliced (no duplicates); UNMATCHED entries (unnamed-def refs,
  non-zero tails) keep the §16a splice path — IR-1 intact.
- v2 chord defs: MIGRATE to the v3 section (was: CARRY). The v2 record's
  pad bytes are discarded when non-canonical (NKY/TWIW's variable pads —
  ER-1 safety: only the v3-attested `00 01` is written) + warned once
  in aggregate. Name residue merges like v3 (same field offset).
- v2 chord components: decoded ones (named def + zero tail) REGENERATE
  as v3 0x35 records; the rest keep CARRY + warn (NKY 86, OON 139,
  TWIW 271 — the unnamed-def population; hex-exact in carriedExtras,
  never silently dropped).
- The §16b "chords / chord definitions → CARRY (decode is P3.3)" ledger
  row is SUPERSEDED by this section.

### 18d. Residuals + observations (P3.3)

- **Name-field residue:** Blackberry rec0/rec6 and the NKY/TWIW name
  fields carry non-zero bytes after the name's NUL (Blackberry's two
  records share a one-byte-shifted pattern — `54 45 2a 39 …` vs
  `45 2a 39 …` — writer buffer residue). Unattributed; clean-room rule
  applies (record, do not invent). Merged back on export (18c) so v3
  round-trips stay byte-stable where the source had them.
- **Pad bytes:** variable in NKY (`40 01`, `83 01`, `05 01`…) and TWIW
  (`99 07`, `00 06`…). Unattributed in both families; v3 corpus value
  is uniformly `00 01`. Normalized on v2→v3 migration + warned.
- **NKY component 34 / OON component 16** (data[5] = 0xf5 / 0x11 on a
  chord component): unknown construct → carry + warn (IR-1). One per
  file; no semantic claimed.
- **Unnamed defs are real data with no model home:** the fret strings of
  NKY/OON/TWIW defs decode fine (the catalog carries them — `name: ""`
  is legal in `ChordDefinition`; only `ChordEvent.symbol` is
  non-empty-enforced), but no event can reference them (validate would
  reject an empty symbol, and inventing names is out of bounds). Their
  components carry. If a future round ever wants diagram-shape rendering
  from file data, the catalog has the bytes.
- **Owner question (non-blocking, OQ-6 pattern):** do TablEdit chord
  diagrams render from the file's fret string when a chord symbol is
  placed, or only from its own library? (Affects whether imported
  shapes SHOULD render on the score; today the score renders symbols
  per FR-11.1 and diagrams render from the built-in library per
  FR-11.2 — the file's shapes ride the model + TEF round-trip only.)

### 18e. Residuals discovered by the P3.3 round (reported, not fixed)

- **Polyphonic source voices crash the editor view.** The v1 model is
  single-voice per measure (03 Q1); real TablEdit files carry
  simultaneous chord stacks in one voice — WhenTheRoll track 3 ("Rhythm
  Guitar") m2 is eight notes / 40 slots (two "half + 3 quarters"
  stacks at pos 4 and pos 12), Are You Washed m1 is nine notes / 18
  slots, and the sweep of every chord-bearing corpus file finds
  overfull measures in most of them (WhenTheRoll 4 tracks, TWIW 4 of
  7, OON 3, NKY 1, leaning/unclouded_day/Blackberry/There Is Power 1-2
  each). The P2.6 import keeps every note (the model is position-free
  — the overlap lives in the SOURCE positions, which the model drops),
  and layoutTrack's overfull guard (P1 review item 2) then fails loudly
  by design — so importing those files renders as a crash. The
  serializer CLAMPS overlapping start positions on export (§16e), so
  the export path already treats the overlap as unrepresentable; the
  import/render path has no equivalent degradation. This is a model /
  product decision (multi-voice representation, or an import-time
  clamp mirroring §16e), NOT a chords problem — the P3.3 round merely
  surfaced it (the first e2e to import a polyphonic corpus file through
  the UI). Recorded here per the clean-room reporting discipline; the
  P3.3 e2e + demo use grid-legal material instead (the synthetic
  chord fixtures; the technique fixtures' dense voices are parse
  material only).
- **synthetic-techniques-v2.tef overflows the 4/4 grid.** Its m1
  carries nine technique notes totaling 28 slots (the P2.6 author
  packed positions that do not match durations). The fixture was
  parse/round-trip material only and never rendered, so the overflow
  went unnoticed until the P3.3 e2e touched it. Left as-is (fixing it
  means re-pinning the technique fixture tests' durations — a separate
  deliberate act); the P3.3 chord e2e uses synthetic-chords-v2 instead,
  which is grid-legal.
- **Chord edge clamp (rendering-side).** A chord on beat 1 of a
  WRAPPED system centers at the system's x=0 — half the glyph outside
  the SVG. The layout now pushes edge-adjacent symbols inward by half
  their estimated width (FR-12.7.3 centering holds where there is
  room; at the edge, legibility wins). Most corpus chords sit on
  position 0, so this case is common after import — recorded because
  it is a TEF-data-driven rendering decision, not a pure layout one.
- **ER-1 artifact regenerated — Phase-2 owner evidence STALE for one
  artifact.** `er1-family-a-debt-ThereIsPower.tef` (and its byte-
  identical golden twin `golden-ThereIsPower-debt.tef`) was regenerated
  at P3.3: the §18c chord-component regeneration re-anchors the 0x35
  records to the event track's first string and re-emits them in
  document order (the P2.7 writer had spliced the source components
  verbatim) — 665 bytes differ from the Phase-2 bytes (both files
  still 7140 bytes; the §6 pin is intact). The other three ER-1
  artifacts are byte-identical to Phase-2. Consequence, recorded in
  ER1-CHECKLIST.md as well: regenerated at P3.3 — Phase-2 owner
  evidence stale for this artifact — owner re-open required at P3
  gate. (The §16f "all four opened without repair prompts" record of
  2026-12-21 stands for the three unchanged artifacts.)
- **The chord band is a click dead zone (interaction residual).**
  `resolveCanvasTarget` accepts a click only at y ≥ staffTopY −
  tolerance (half the line spacing = 10 px), while the band sits
  TECHNIQUE_ZONE_TOP_PX + CHORD_BAND_HEIGHT_PX = 38 px above
  staffTopY — clicking the band resolves as 'outside': an armed
  library placement disarms, and right-clicking a symbol opens no
  menu (the chord menu rows live on the measure-scope menu reached
  from the staff below the band).
- **Compound-meter odd chord positions unreachable by click.**
  `slotOffsetToChordPosition` maps slot → position at ratio 2 in
  compound meters (6/8: six eighth-note slots ↔ twelve sixteenth
  positions), so click/menu entry yields EVEN positions only;
  odd-position chords imported from TEF render and round-trip but
  cannot be targeted by the UI edit/remove flow. Documented
  capability gap, not a defect in the position grid itself.
- **Edit/remove targets only the FIRST chord at a position.**
  `chordAtFor` (document order) picks the first event matching
  measure + position on the track (song-wide or the track's own),
  and `updateChordAt`/`removeChordAt` act on that one event — while
  `layoutSystemChords` PAINTS every duplicate at the position (6 px
  gap, distinct chordIds). The insert-side docs cover duplicates
  (layoutTrack's placement note); this asymmetry is the residual —
  editing or removing a duplicated position always hits the first.

### 18f. Ban-AngelineBaker-Bas chord investigation (owner report 2026-12-24) — VERIFIED: text-only chords; the file carries NO chord objects (honest absence pinned; NO decode change)

Owner report (cross-checked in TablEdit): importing
`Ban-AngelineBaker-Bas.tef` brings in NO chords (`document.chords` and
`chordDefinitions` both absent) while the comparison file `Are You
Washed In The Blood Beginner Banjo.tef` brings in 17 events / 3 defs;
the owner reports AngelineBaker "HAS chords" in TablEdit that the
import drops. Byte-level investigation (2026-12-24) resolves the
report: **the file contains no chord objects at all** — the chord
names exist ONLY as text-section entries, which ride the `v2-text`
extras losslessly and (per the §18a posture) never become
`ChordEvent`s. The import is faithful; nothing was dropped.

**Byte evidence (0-based offsets; file = 4200 bytes):**

1. **No chord defs.** `chordsCount` @236 = `0x00` (AYWB @236 =
   `0x03`). A whole-file scan for the 32-byte record shape (14 fret
   bytes + NUL-terminated name @14 + pad @30..31) finds only false
   positives inside the component stream, the text section, and the
   print-metadata tail — no genuine catalog exists anywhere.
2. **No chord components.** Component accounting @256: 544 components
   (258..3522, 6 bytes each) = 518 notes (record[2] lower5 ∈ 1..6,
   including the bit-5 set 0x21..0x26) + 25 × type `0x1d` (lower5=29,
   the scale/special/syncopation set — §15 posture: carried, never
   attributed) + 1 × type `0x00` (unknown population, IR-1). ZERO
   components carry record[2] & 0x1f == 28 (the chord set) — not even
   the bit-5 variant `0x3c` (scale diagram). The four raw `0x1c` bytes
   in the file (@403, @409, @2437, @2443) are component PAYLOAD bytes,
   never type bytes.
3. **The chord names live in the TEXT section only.** @3522..3619
   (walk: repeats(0) → texts; record = [len][flag][len−1 text bytes]
   [trailing 00]; every flag `00`): `"A"`, `"G"`, `"D"`, `"D/F#"` —
   the I/IV/V (+ slash) names of the tune in the key of D (prose field:
   "Basic Banjo,Key of D, Drop C Tuning- Capo 2") — then 7 section
   labels (`"Kickoff"`, `"Basic"`, `"1st A Part"`, `"2nd A Part"`,
   `"1st B Part"`, `"2nd B Part"`, `"Ending"`). Text records carry NO
   position bytes — the section is an unpositioned label list, not
   placed chord objects. All 11 entries ride the `v2-text` extras
   (pinned in `chord-roundtrip.test.ts`).
4. **Header layout is self-consistent — NO version shift.** Every count
   cross-checks: texts=11 walks EXACTLY onto the track blocks (@3620
   "Banjo Solo": 5 strings, capo 2; @3670 "Guitar Rhythm": 6 strings);
   songStrings @240 = 11 = 5+6; trackCount @241+1 = 2; hasNotes @238
   = 0; percussion/rhythm @234/@235 = 0. The 226-228 neighborhood
   divergence vs AYWB (`e0 01` vs `00 00`) is the LE16 field @226-227
   = 480 — exactly AB's post-track tail length (4200 − 3720 = 480;
   the tail is TablEdit print metadata: `Page &p / &n`,
   `&c&2&t &c&6&s &r&3&m`, `&r&3&t - &3&s`). Corpus-wide the field is
   480 in eight files (AB, Arkansas Traveler, AmazingGrace,
   BattleHymnRepublic, LeaningEverlastingArmsBU, NoPowerInTheWater,
   NKY, TWIW) and 0 in four (AYWB, OON, tab-dooley, wildwoodflower) —
   a writer-version print-settings field the parser does NOT consume
   (tail lengths do not always equal it: Arkansas 499, NKY 684, TWIW
   686, OON 210 with field 0 — semantics unattributed, recorded not
   invented). The "header counts shifted" branch is CLOSED: a shift
   would desynchronize the section walk, and the walk lands byte-exact
   on both track blocks (AB parses clean today — the pins are intact).
5. **Type-0x1d components are NOT text anchors.** Their data[3] spans
   0..10 with a skewed population (0:5, 1:5, 2:9; 4/6/7/8/9/10 once
   each), anchored at measure starts (mostly pos 0/128) on the drone
   string — 25 components against 11 texts, no 1:1 mapping. The
   syncopation/special population per the §15 posture; the reference
   discards them; unchanged.

**Corpus precedent — text-only chords are an established pattern.**
`tab-dooley-17278-3949181452012.tef` is ALSO chordsCount=0 with chord
tokens in its text section (`"G chord"`, `"C chord"`, `"D chord"` +
bare `"G"`, `"C"`, `"D"` — the §4 catalog) and ALSO decodes zero chord
events. AYWB is the contrast case that proves the decode posture
discriminates the two files correctly: chordsCount=3 @236, 3 name-only
defs (all-0xff fret strings — §18a), 17 lower5=28 components (zero
tails) → 17 events. AB has neither defs nor components — the
difference is in the FILES, not in the decoder.

**Owner reconciliation item (open question, non-blocking).** What
TablEdit displays for AB cannot be decided from bytes alone: if his
TablEdit shows chord SYMBOLS with diagrams like AYWB, his TablEdit
copy differs from this corpus file (or TablEdit synthesizes the
display from the text entries — a display convention, not file data);
if it shows plain text above the staff, our decode is the honest
answer and the import is complete (the texts ride the extras). Pinned:
the `Ban-AngelineBaker-Bas` case in `chord-roundtrip.test.ts` asserts
zero events + absent defs + the `v2-text` extras carrying the four
chord tokens — a future "fix" minting chord events from AB text must
confront these bytes first.

**AMENDMENT (§22, owner report 2026-12-26).** Items 3 and 5 of the
evidence above stand for the RECORDS (no position bytes inside them)
and for the chord census (zero chord components), but their
decode conclusions are SUPERSEDED for the text positions: the v2
texts section is the BODY list, and the PLACEMENTS ride the
`0x1d` component population as body-index references (22a/22b).
Item 5's "25 against 11, no 1:1" rejection missed the multi-reference
shape the v3 corpus proves (one body referenced N×). The import now
anchors the decoded texts from those references (22d); the chord
posture (no ChordEvents from AB text) is unchanged.

## 19. P3.4 multi-track & song-structure round (2026-12-21) — track

## management, migration policy, structure events, §18e interaction

The P3.4 work item (06): add/remove/rename/solo/mute tracks (sidebar
list + row-switching per FR-12.3.3–4), mixed-instrument songs
(FR-8.4.1), per-track instrument change with tuning migration prompts
(FR-8.4.2), mid-song time-signature/key changes (FR-3.1.2 completion).
This section records the round's decisions, the TEF evidence, and the
residuals — reported per the clean-room discipline, specs not edited.

**Owner decision (2026-12-25): chord text stays EXCLUDED from the document.**
Where a v2 file carries chord names only as text-section entries (AB: "A",
"G", "D", "D/F#" + section labels; tab-dooley likewise), they do NOT enter
the document model or any UI — the doc has no text/lyrics field yet (03 Q2
reserved; v2 backlog). They ride the `v2-text` EXTRAS carry only, so export
re-emits them hex-exact (IR-1 losslessness); no renderer consumes them.
When lyrics/chord-lyrics land, that item decides whether the tokens graduate
into the model or stay carry-only.

### 19a. Model + store mapping (no 03 deltas required)

- **Track management lives entirely above the model.** 03 `Track`
  carries id/name/instrument/connected/measures — P3.4 adds nothing to
  it. Add/remove/rename/copy are document-shape commands (core/edit/
  operations.ts); the sidebar drives them through the store.
- **Solo/mute are SESSION UI STATE, not document state** (FR-5.1).
  Rationale: 03 `Track` has no solo/mute fields; TEF track blocks
  carry midi/pan/volume/connected only (§12) — no counterpart exists,
  so persisting them would either invent format data or drop it on
  export. They behave like selection/zoom: reset on song swap, not
  undoable (UR-3 posture), pruned when a track is removed.
  **Solo/mute semantics decision** (FR-5.1 "mute = visual only in
  P3", read exactly): in the FR-12.3.4 single-track view, mute marks
  the row AND dims the visible score (the mockup's `.mutedtrack`
  opacity treatment — the mockup fixes look and vocabulary); a solo
  set marks non-soloed rows; neither suppresses the selected track's
  rendering (the row switch is the user's explicit choice). Audio
  semantics arrive with P4 playback (FR-6.1), which will honor both
  flags. The rendering-suppression question is answered: suppression
  is DIMMING, per the mockup — hiding the selected track's score
  would fight FR-12.3.4.
- **Copy track (FR-5.2)** deep-clones the track (id/name from the
  store: uuid + "<name> (copy)", base truncated to the name bound) and
  copies the source's chord-LINE events with the new trackId (§18b:
  the trackId anchor is the track's chord line). Song-wide chords
  (trackId absent) are not copied — they belong to the song view.

### 19b. FR-8.4.2 migration policy (recorded decision)

FR-8.4.2 pins the PROMPT ("per-track instrument change after song
creation (with tuning migration prompts)"), not its internals. The
recorded policy:

- **Fret numbers stay AS WRITTEN** — the product is positional, not
  pitch-based. FR-3.3.3's withdrawn-transpose rationale ("offering a
  control that can produce unplayable output is worse than not
  offering it") rejects pitch-preserving fret remapping as a product
  concept; the same logic covers tuning-value changes (Standard E →
  Drop D keeps the fingerings; the pitches shift, the tab does not).
- **The prompt fires ONLY on orphan risk** — the target instrument
  has fewer strings than the track's notes reference (rests never
  count: their string value is ignored, 03). Same-or-more strings
  apply directly (nothing to decide). The prompt states the orphan
  count and offers: **Keep as written** (orphans dropped — the count
  is stated, never silent; keeping them would corrupt the document:
  layout throws on unknown string indexes) / **Discard all notes**
  (fresh start) / **Cancel**.
- **Capo survives the change** (annotation on the track, not
  instrument data; FR-8.1.4 as-written convention). Capo EDITING
  stays deferred to P3.6 (06: "UX finalization lands in P3.6").
- One undo entry covers instrument + notes together (the command
  captures the whole previous track).

### 19c. Measure ops are SONG-WIDE (divergence model) + event remapping

**The decision (P3.4 review round — recorded):** measure insert/delete
are **song-wide** — they apply to EVERY track, not to the one track the
menu was opened on. The reviewer's two options were (a) song-wide ops
or (b) per-track ops + a recorded divergence residual + menu gating
when the song has >1 track with mid-song events. **Option (a) won**,
for reasons the review itself surfaced plus two the codebase pins:

- **05 FR-3.3.1 is silent** ("Insert/delete measure" — no per-track
  vs song-wide wording; checked before deciding, as instructed), so
  the choice is a recorded judgment call, not a spec violation.
- **TablEdit's grid is song-wide** — the corpus invariant
  multitrack-decode/corpus-sweep pins ("every track carries the full
  song-level measure list"), and the serializer ENFORCES it: "the TEF
  measures block is song-level (all tracks must agree)" — per-track
  measure ops could produce a document that **fails export** mid-edit.
- **The store's own addTrack spans the max measure count** — the app
  already assumes a uniform grid; per-track ops contradict it.
- **Document-level events are song-wide** (03: tempo/ts/key/chords
  span the whole song; resolveMeasureTimeSignatures is song-wide). A
  per-track delete at M drops the at-M events while OTHER tracks still
  hold M — the review-confirmed data loss (chords on untouched
  tracks' chord lines vanishing). Song-wide delete makes the at-M
  drop CONSISTENT: the anchor measure is gone from every track, so
  dropping its events is never cross-track loss; the uniform-grid
  invariant survives from any uniform start (the serializer contract
  stays true by construction), and the remap rules below are sound.
- **Alignment is preserved by construction** — no grid-misalignment
  residual to record, no menu gating needed (option (b)'s costs
  evaporate).

Implementation: `createInsertMeasureCommand`/`createDeleteMeasureCommand`
dropped their trackId parameter (the ops address the SONG grid: insert
bound 0..maxMeasureCount, delete bound 0..maxMeasureCount−1 — both
against the max measure count across tracks). A hand-authored DIVERGENT
document degrades gracefully instead of throwing: insert appends at a
short track's end (min-clamp — no hole), delete skips tracks that never
held M; the song-wide last-measure guard throws only when a track that
HOLDS M would be emptied. The review's out-of-range guard need became
structurally unnecessary: events are < maxMeasureCount, an at-M event
is dropped, everything above M shifts −1, and the max-count track always
holds M when M < maxMeasureCount — so the new bound is maxMeasureCount−1
and no survivor can cross it (unit-pinned, both shapes, including
validate-clean assertions; the emptied optional key/chord fields are
REMOVED, not left as `[]` — the 03 optional shape).

operations.ts's P1 module doc deferred event-index remapping to "a P3
concern when mid-song changes (FR-3.1.2) land" — they landed HERE:

- **Insert at M**: events with measureIndex ≥ M shift +1; the initial
  (measureIndex 0) event NEVER moves (the serializer requires the
  first ts event at 0; the opening signature/tempo anchor the song).
- **Delete at M**: events beyond M shift −1; events anchored EXACTLY
  at M are DROPPED (their anchor measure is gone — keeping them would
  point at the replacing measure (ambiguous) or past the end
  (invalid)); undo restores the previous lists wholesale (snapshot
  exact — the per-track measure arrays ride the same capture).
  **Side effect — a pre-existing hole fixed**: deleting the last
  measure used to leave chord events past the end (validate.ts flags
  them; the cache would reject the document). They now ride the drop.
- **The M=0 edge** (deleting measure 0 of a song with a change at
  measure 1): the initial stays at 0, the shifted change collides at 0. Resolution is deterministic (stable sort by measureIndex; the
  later document-order entry wins — musically right: the change that
  governed old measure 1 governs the new first measure). The edge does
  not round-trip event indices exactly; recorded as a known
  limitation (mid-song signature changes are uncharted territory per
  §15f anyway).

Tests: the review's two shapes are pinned in operations-p34.test.ts
(the cross-track chord drop + grid alignment; the max-holding-track
bound with validate-clean assertions), the song-wide store shape in
editorStore.test.ts, and the user-visible shape in
tests/e2e/multitrack.spec.ts (delete from one track's menu shrinks
EVERY track; undo restores all).

### 19d. Change-marker rendering (05 pins no treatment)

FR-12.7.2 covers the OPENING system (tuning letters + time signature);
05 pins no mid-song change-marker treatment. Recorded judgment call:
at every measure where the resolved signature differs from the
previous measure's, or a key event anchors (measure > 0), the new
values print at the measure's left edge in the technique zone (the
band the layout reserves on EVERY system) with a background knockout
(the TechniqueTextItem precedent). The opening (measure 0) never
carries a marker — the first-system header owns it, and the P1.5 pin
keeps the opening key stored-only (no system label). Suggested spec
wording (delta, not edited): FR-12.7.2 could gain "a system carrying
a change point prints the new signature/key at the change measure".

**Z-order (P3.4 review round — recorded):** the system paints the
markers LAST — after the measures' technique layers — so the knockout
rect wins over any technique glyph landing in the same band (the
marker shares the technique zone with bend arrows / P.M. markers at a
measure's left edge; the pre-review order let the glyphs strike
through the label). Canvas targeting is geometric (interaction.ts),
never DOM-hit, so the later paint order cannot swallow clicks. The
alternative (record the collision as a residual) was rejected — the
fix is clean and the residual would be a permanent engraving wart.

### 19e. TEF evidence for structure events (both families)

- **v3 (Family A)**: per-measure ts + key-byte decode (runs collapse
  into events) and the serializer's per-measure expansion round-trip
  deterministically: 4/4→6/8, 4/4→9/8 (Ban-AmazingGrace's signature
  AS A CHANGE — the corpus carries 9/8 only as a header signature),
  key runs G→D; the "C" key event keeps its recorded warn-and-drop
  behavior (TEF 0 = no signature). src/core/tef/ts-key-roundtrip.test.ts.
- **v2 (Family B)**: the type-27 ts-change decode (reference formula)
  has ZERO corpus instances (§15f: "no Family B file carries a
  type-27 component — scan re-verified") — the decode path is pinned
  by a HAND-AUTHORED minimal file in ts-key-roundtrip.test.ts (clean
  room, bytes from §3/§12/§15). Family B carries no key field (prose
  only — recorded). The §16b migration carries v2 ts changes into the
  v3 measures block; the dropped v2 component rides the REPORTED drop
  warning. **Encoding unverified**: no writer ground truth exists for
  type-27 (the writer's location layout across a change is uncharted
  — §15f); the decode is reference-faithful, the encode path has no
  corpus verification. Recorded, not fixed.
- **Key-change components**: the corpus's key population is m0:G runs
  only (leaning/unclouded_day/mountain_music); no mid-song key
  components exist to decode. The v3 key-byte path + the app's key
  entry cover the gap.

### 19f. §18e interaction (polyphonic residual — kept loud)

P3.4 did NOT touch the overfull guard path. The interaction, recorded:

- Multi-track rendering is per-track (FR-12.3.4 single-track view):
  each visible track lays out on its OWN grid; a polyphonic track
  still fails the guard LOUD (§18e unchanged). The WhenTheRoll
  decode-OK/layout-throws-loud pair is now PINNED
  (src/core/tef/multitrack-decode.test.ts) so the residual cannot
  regress silently.
- **No e2e imports a polyphonic file through the UI** — that path
  crashes the editor view by design (§18e); the suite deliberately
  avoids it.
- **Fixture rationale (the exit criterion's "corpus sample" half)**:
  EVERY multi-track corpus sample is polyphonic (tab-dooley, leaning,
  WhenTheRoll, unclouded_day, Arkansas Traveler, ... — §18e's sweep).
  The render/edit/re-export half of the P3.4 exit criterion therefore
  runs on synthetic/synthetic-multitrack-v3.tef — grid-legal by
  construction (guitar + mandolin + banjo; build script
  tools/tef-fixtures/build-multitrack-fixture.mjs) — mirroring the
  P3.3 chord-fixture precedent. The corpus DECODE half stays pinned
  by corpus-sweep + multitrack-decode.test.ts (tab-dooley's 4 mixed
  tracks, including the FR-8.1.2 pitch-keyed "mandolin"→banjo-GDAE
  resolution + name-mismatch warning). Reported as a delta: the exit
  criterion's wording ("imports from a corpus sample") is satisfied
  at the decode level only; the render-level proof is synthetic.

### 19g. Residuals + deltas (P3.4)

- **Exit-criterion wording delta** (19f): corpus decode-level import
  proof; synthetic render-level proof.
- **v2 type-27 encode unverified** (19e): decode reference-faithful;
  no writer ground truth. Uncharted territory (§15f) — recorded.
- **Change-marker treatment unpinned in 05** (19d): recorded judgment
  call + suggested wording.
- **Capo editing + Custom tuning editor (FR-8.1.3) stay P3.6** (06):
  the sidebar's instrument/tuning dropdowns ship; capo stays read-only
  with a phase tooltip; a track whose tuning matches no preset shows
  a disabled "Custom (imported)" option.
- **Track-name bound 64 chars** (judgment call — 05 pins none; TEF
  names are short NUL-terminated strings; the v3 name field holds
  maxTrackSize − 32 bytes). The ts dialog's numerator range 1–16 is
  likewise a judgment call (computeSlotGrid accepts more; 16/8 covers
  the corpus + real repertoire).
- **Solo/mute not persisted** (19a): session state by design; if a
  future phase wants them per-song, 03 + the TEF shape need a delta
  first (no counterpart exists today).
- **Track copy chord-line copy** (19a): judgment call — the chord
  line is musical content of the track; song-wide chords are not.
- **M=0 delete collision edge** (19c): deterministic, documented,
  rare; does not round-trip event indices exactly.
- **The ts remove row's m0 condition is unit-pinned only**: m0 is
  full in every fixture (notes fill the measure), so the e2e cannot
  right-click into m0's measure menu; the menuItems unit tests cover
  the condition wording.

### 19h. P3.4 review round — recorded decisions (post-§19g addendum)

The review of the P3.4 chunk surfaced two MUST-FIX items, four
SHOULD-FIX items and four nits. The divergence-model decision is
§19c (song-wide measure ops — recorded there with its rationale); the
change-marker z-order is §19d (paint-after). This addendum records the
rest:

- **Measure-delete cross-track chord loss (MUST-FIX, fixed by §19c):**
  the pre-decision bug was real — createDeleteMeasureCommand was
  per-track and dropped EVERY at-M document event, including chord
  events on OTHER tracks' chord lines while those tracks still held
  the measure (repro: chords at m2 on tracks A+B; delete m2 from A →
  B's event vanished, B still had 3 measures). Song-wide delete makes
  the drop consistent (the anchor measure is gone from every track);
  the review's out-of-range guard is unnecessary by construction
  (§19c proof) and the bound shapes are unit-pinned with
  validate-clean assertions instead.
- **KeySignatureDialog silent no-ops (SHOULD-FIX, fixed):** "No key
  signature" at a measure with NO anchored key event was a silent
  no-op (the store's remove is a no-op when nothing is anchored), and
  re-confirming the pre-fill burned an undo entry on a redundant
  event. The dialog now disables the removal option when no event is
  anchored (with an honest note explaining where the measure's key
  comes from) and disables the unchanged submit (the ts dialog's
  pattern) — both pinned in tests/e2e/multitrack.spec.ts.
- **ts-dialog out-of-range crash path (SHOULD-FIX, fixed):** the
  auxiliary keyboard layer is global (only form-field targets are
  exempt), so Ctrl+Z with the dialog open can shrink the visible track
  under it — resolveMeasureTimeSignatures(...)[measureIndex] would
  read undefined.numerator. Fixed with a stale-dialog guard: the
  structure dialog closes (effect) and is withheld (render guard)
  when its target measure no longer exists on the visible track. The
  focus-trap alternative was rejected — blocking undo while a dialog
  is open is worse UX for a power-user shortcut.
- **instrumentChangeImpact bound alignment (SHOULD-FIX, fixed):** the
  selector counted `string >= nextStringCount` only while
  createSetTrackInstrumentCommand also throws on `string < 0` — a
  corrupt negative-string note would skip the migration prompt and
  then blow up the command. Both the impact selector and the 'keep'
  migration filter now mirror the command's throw bound exactly
  (unit-pinned both sides).
- **changeTrackInstrument keep/discard asymmetry (nit, fixed):** the
  'discard' branch hand-picked `{ clef, voices }` while 'keep' spread
  the measure — a future-field trap. Both branches now spread (the
  clef survives the discard; the shapes match).
- **build-multitrack-fixture.mjs comment lie (nit, fixed):** the
  MANDOLIN_GDAE bytes are tab-line order (string 1 = top line first)
  with the HIGHEST course leading — E5 E5 A4 A4 D4 D4 G3 G3 — the
  reverse of the mandolin preset's internal string order (G→E). The
  old "(tab order: 1st course first)" annotation conflated the two
  orders; the comment now states what the bytes are (and the codec
  note in core/instruments/mandolin.ts already documented the same
  reading for WhenTheRoll's course bytes).
- **e2e expect.poll on synchronous note counts (nit, fixed):** the
  store commit + Preact render are synchronous with the click — the
  three migration/tuning note-count polls became direct
  `toHaveCount` assertions (retry ceremony for an already-settled
  DOM).
- **Empty CSS rule .track-row-wrap (nit — NOT REPRODUCED):** the rule
  at src/app/app.css carries a body (display/align-items/gap/width —
  the track row's flex layout) and no empty rule exists anywhere in
  the source CSS (scanned); git history shows it never shipped empty.
  Nothing to earn or remove — recorded so the nit is not re-raised.

## 20. are_you_washed.tef owner-report round (2026-12-23) — onset-preserving import + chord-stack-aware width guard

The owner reported against `specs/fixtures/tef-samples/are_you_washed.tef`
(5 tracks, 65 measures, all 4/4, 120 bpm — "Are You Washed In the
Blood"): _"Some tracks import and others don't. On the tracks that do,
the first two notes of the 'melody' tracks are incorrectly placed in
measure 1 — they start on beat 3 in TablEdit, beat 1 in our app. The
other tracks (no 'melody' in the name) give a malformed error in the
app but work fine in TablEdit."_

**Fixture provenance:** the file landed with 4370090 (the P4 header
bound commit) and was deleted one commit later by d0dd5a4 ("drop stray
un-pinned corpus artifact (sweep pin mismatch)" — the sweep requires
the corpus directory to equal the PINS keys, and the file had no pin).
Restored from git history and NOW PINNED (corpus-sweep PINS +
TECHNIQUE_PINS; analysis entry in the PINS map) — it must stay.

### 20a. Root causes (both verified against the bytes)

1. **Pickup misplaced (the 'melody' tracks).** The P1-era import
   posture was position-free: `document-builder` sorted notes by
   (position, file order) but the model carried NO placement, so
   layout re-derived placement from durations. The beat-3 pickup
   (sixteenth positions 8/12 in m0 of both melody tracks) rendered on
   beats 1/2. The wire position was decoded correctly and then
   DROPPED.
2. **"Malformed" on the other tracks (Banjo (Lead), Banjo (alt),
   Guitar (Rhythm)).** The owner-visible error was layoutTrack's
   overfull guard (`measure N overflows its 4/4 grid` — 18/36
   sequential slots vs the 16-grid). The trigger was the builder's
   OVERFULL GUARD, which summed SEQUENTIAL durations without grouping
   simultaneous notes: a chord stack of k notes at one position
   counted k spans (Lead m1: nine eighths, two sharing position 2 →
   18 slots; Rhythm m1: the 3-note strum stacks → 36 slots). The
   guard then refused stack grouping, the notes stayed sequential,
   and layout's legacy cursor threw.

### 20b. The fix (import side; no decode convention was wrong)

- **Import mints absolute onsets from the decoded positions**
  (document-builder). Onset units are the model's SLOT grid (the
  layout's): identity for v3 simple meters (the corpus default), 2:1
  for denominator-8 compound meters, and the v2 native grid
  (256/4/4, signature-scaled — reported per placement as
  `positionGridSize`) rescales by the grid ratio. Chord-stack members
  share their leader's onset automatically (same position → same
  floor). Implicit leading rests stay HOLES (bare staff) — no rest
  entries are minted (the file carries zero 0x33 components; the
  mandate's "holes where rests are implicit" holds by construction).
- **THE FINE-GRID FALLBACK:** a measure whose wire positions do not
  ALL land on slot boundaries (sub-slot precision the slot grid
  cannot express — Ban-AmazingGrace's 9/8 sixteenths are HALF-slot
  spaced (slot = eighth; m3/m6/m9/m12) and its m4 triplet run lands
  at quarter/half-slot offsets; synthetic-techniques-v2's packed
  positions) keeps the legacy duration-driven placement (no onsets;
  layout walks it cumulatively, exactly as pre-fix). This keeps the
  fine-grid v2 population's rendering byte-stable and its RT-1
  migration symmetric. The fallback is per-measure all-or-nothing: a
  SINGLE sub-slot position dooms the whole measure to legacy
  placement, forced by layoutTrack's hasOnsets-every contract (a
  measure is onset-driven only when EVERY note carries one) — the
  alternative (flooring the sub-slot positions onto slots) would
  misgroup sequential sub-slot notes as chords (two sixteenths at
  6/8 positions 0/1 share one floored onset).
- **THE OVERFULL GUARD is onset-aware:** ONE span per distinct onset —
  the widest note in the stack — clamped to the gap until the next
  distinct onset (the owner onset model: a run sustains until the next
  onset; layout + deriveDurations clamp overlong runs). The clamped
  spans telescope to ≤ the grid for in-range onsets (each span ≤ the
  gap to the next onset; the gaps sum to last−first ≤ slots), so the
  refusal is UNREACHABLE for non-negative onsets — it stays as a
  decode-regression tripwire (a future onset-minting regression fails
  loudly at import instead of poisoning layoutTrack).
- **THE CLAMP GUARD compares onsets against the FLOORED onset of the
  LAST WIRE POSITION** — floor((ppm−1)·slots/ppm), the §16e clamp
  target in onset terms. That equals slots−1 for den ≤ 16 (v3 4/4
  position 15, v2 native 240, 9/8 position 17), but at den ≥ 32 the
  wire grid is COARSER than the slot grid (positionsPerMeasure
  truncates while slotsPerMeasure rounds — 4/32: ppm 2 < slots 4), so
  the comparison targets the floored value (2/32 → onset 0, not 1;
  16/64 → 12, not 15). (The original pre-onset comparison was
  unit-broken for v2 — native 240 vs 15.) A genuine last-position
  stack stays sequential (the recorded residual posture, now
  consistent across families).
- **Serializer (export) side:** onsets place notes at their wire
  positions (slot → v3 grid conversion in placement.ts — exact for
  every valid meter in the corpus); the v2→v3 migration filter clears
  ORPHANED chord members (a member whose §15c type-bit-5 leader was
  dropped carries a plain onset — wildwoodflower m1/m6: the v2 stack
  at native 32 pairs a kept eighth with a dropped fret-210 eighth;
  the orphan would otherwise export member-less and the re-import
  would disagree). (AMENDMENT 2026-12-24, §15c: the offset removal
  empties the drop population — the wildwoodflower m1/m6 orphan no
  longer arises; the filter stays as the representability guard.)

### 20c. The Rhythm m1 decode truth (the owner's "our decode is the suspect" hypothesis — tested FALSE)

The task hypothesis was that Rhythm m1's grouped width (naive
4+4+8+4 = 20 > 16) proved a duration/position decode bug in v3.ts.
Byte-level inspection says otherwise — the file genuinely contains
what we decode:

```
rec@2237  loc=20944  m1 p8  s26 type=0x04 payload=[43 00 00 00 00 00 00]
rec@2297  loc=24360  m1 p12 s21 type=0x04 payload=[46 00 00 00 00 00 00]
rec@2309  loc=24368  m1 p12 s22 type=0x01 payload=[46 00 00 00 00 00 00]
rec@2321  loc=24376  m1 p12 s23 type=0x01 payload=[46 00 00 00 00 00 00]
```

- b0 = 0x43 → duration class 3 = HALF (§10 enum; dynamics 2);
  b0 = 0x46 → class 6 = QUARTER. Every chord-component tail byte is
  zero — no hidden duration/position bits ("chord-component tails"
  carry nothing).
- Location 20944 = 13824 (measure-1 base: 32 × 27 strings × 16
  positions) + 8 × 864 (position 8) + 26 × 8 (string 26) — the
  position decode is exact; the p12 chord sits at position 12.

**TablEdit's measure genuinely contains a beat-3 HALF on the bass
string overlapping the beat-4 chord on the upper strings** —
per-string polyphony, valid in TablEdit (the corpus is full of it —
§18e). The onset model's span clamping (a note sustains until the
next onset) is the faithful single-voice representation: the half's
GRID span is cut at the beat-4 onset, so the measure's grouped width
is 4+4+4+4 = 16 — it fits. No v3.ts change was needed; the decode is
pinned by `src/core/tef/are-you-washed-import.test.ts` (which carries
the byte evidence in its module doc).

### 20d. §18e/§19f interaction — the polyphony residual is NO LONGER A CRASH

§18e recorded "importing those files renders as a crash" (the
layoutTrack overfull guard failing loud on the position-free import)
and §19f kept it loud. This round SUPERSEDES that posture for the
import path: positioned sources import with onsets and the onset
layout absorbs the overlap (clamped spans — the documented
"imported poison clamps" rule, deriveDurations). WhenTheRoll now lays
out all 4 tracks (its m2 "half + 3 quarters" stacks stay sequential —
mixed durations — and its overlapping notes render clamped).
layoutTrack's legacy-path guard REMAINS loud for onset-free documents
(P1 review item 2 — poisoned/hand-built documents still fail hard).
The multitrack-decode WhenTheRoll pin was updated accordingly (a
deliberate pin change; the sweep's note counts are untouched).

### 20e. Export-bytes drift — goldens + ER-1 artifacts regenerated

Onset-preserving export changes the component LOCATION fields of
GAPPED/OVERLAPPED sources (the old export crammed them sequentially
— §16e; the new export carries the source's own wire positions —
TablEdit's representation). DURATION-CONSISTENT sources are
byte-identical (golden-gt-guitar / golden-guitar-capo /
golden-new-song pins hold). Regenerated (TEF_REGENERATE=1; the golden
suite re-imports them clean): golden-WhenTheRoll,
golden-mountain_music, golden-ThereIsPower-debt,
golden-tab-dooley-familyB, golden-synthetic-techniques-v2 + the three
regenerated ER-1 artifacts (er1-family-a-WhenTheRoll,
er1-family-a-debt-ThereIsPower, er1-family-b-tab-dooley). Document
content is unchanged — RT-1 pins document equality + extras
equivalence + byte idempotency for every affected corpus file.
**Owner re-open required for the three regenerated ER-1 artifacts at
the next gate** (recorded in ER1-CHECKLIST.md, the 2026-12-23
update; er1-new-song.tef is byte-identical).

### 20f. Pins added (this round)

- `src/core/tef/are-you-washed-import.test.ts` — the owner-report
  regression: (a) 5 tracks, no rest entries minted; (b) melody m0
  onsets [8, 12] (beats 3/4), Rhythm m0 empty (hole); (c) layoutTrack
  never throws on any of the 5 tracks; (d) chord stacks share one
  onset (Lead/alt m1 stack at 2; Rhythm m1 stacks at 4/12; the half
  at onset 8); plus the export → re-import round-trip (onsets
  included) and the Rhythm m1 byte-evidence decode truth.
- corpus-sweep PINS: `are_you_washed.tef` (family A/tbed, 5 tracks,
  65 measures, 1702 notes, 323 extras, 0 warnings, 120 bpm) with the
  analysis entry (pickup + chord-stack characteristics);
  TECHNIQUE_PINS: { brush: 1, slide: 12 }.
- family.test.ts: the fixture joins the valid-model (validate.ts)
  list.
- tefIoStore.test.ts (app layer): the review-panel intake pin — ready
  row, no failure banner, 5 tracks, melody pickup onsets [8, 12].
- RT-1/RT-2 comparisons compare the position-free projection (the
  import mints onsets + stack attribution from the wire; content
  equality is the property) + well-formedness assertions on the
  minted onsets; chord-stacks round-trip pin updated to the
  onset-minted expectation; the migration helper models the
  serializer's orphan-member rule 1:1.

### 20g. Review round (fixes + pins for the onset import)

The read-only review returned seven findings; the round's decisions
and pins:

- **Negative-position guard.** The slotAlignedOf comment's "never a
  negative onset" guarantee was false: JS negative modulo calls a
  negative multiple of the slot unit "aligned" ((-16 × 16) % 256 ===
  -0), so a tsMove-shifted v2 successor (the reference keeps tsMove
  alive within the measure) minted a negative onset that layoutTrack
  refuses. THE PICK: `position >= 0` in slotAlignedOf — the measure
  takes the LEGACY placement (the comment's original intent), NOT an
  IR-3 decode rejection: the edge is the reference's own shift
  arithmetic, not wire corruption, and the model boundary absorbs it
  (v2 decode stays reference-faithful). Pin: ts-key-roundtrip.test.ts
  hand-authors a v2 file (type-27, data[3] = 64 → tsMove 256, a
  multiple of the 4/4 slot unit; successor at 240 → native −16) —
  the measure lands legacy, m0 still mints its onsets, layoutTrack
  never throws.
- **Clamp guard at den ≥ 32.** The guard now compares against the
  last position's FLOORED onset, floor((ppm−1)·slots/ppm) — identical
  to slots−1 for den ≤ 16, correct where the wire grid is coarser
  than the slot grid (§20b). Pins: document-builder.test.ts (2/32,
  4/32, 16/64 piles stay sequential; a pair away from the last
  position still groups).
- **Overfull guard → honest tripwire.** Telescoping makes the
  aligned-branch refusal unreachable for non-negative onsets; kept
  as a decode-regression tripwire (comment + §20b amended).
- **Duplication pin.** position.test.ts: slotsPerMeasure ===
  computeSlotGrid().slotsPerMeasure for every valid signature
  (den 2–64 × num 1–16) — drift guard on the tef/layout formula
  duplication.
- **Fine-grid fallback granularity.** The §20b trade sentence above,
  plus document-builder.test.ts pins the v3 compound fallback
  (6/8 + an odd-position sixteenth → the whole measure legacy; the
  even-position contrast still mints onsets).
- **Checklist typography.** ER1-CHECKLIST.md's 2026-12-23 section:
  the split RT-1 parenthetical repaired, `*` bullets normalized to
  `-` (the owner follows the doc at the gate).

## 21. P5.12 text-sections round (2026-12-25) — the §18f v2-text graduation + carry reconciliation (no double carry)

The P5.12 work item (06): text sections render in the editor above
the staff and in print; a text line is editable inline; chord names
in text stay EXCLUDED from the chord model (§18f decision unchanged).
This section records the lane's model-home decision, the carry
reconciliation, and the residuals. Per the clean-room discipline:
specs 03/05/06 carry the wording deltas; this ledger carries the
format decisions.

### 21a. Model home: TabDocument.texts (the §18f graduation)

- **The element.** `TabDocument.texts?: readonly TextSection[]` —
  document-level, song-wide, ORDERED list.
  `TextSection = { text, measureIndex? }`: the raw text (may carry
  `\n` — rendered as stacked lines; empty segments render no line) +
  an OPTIONAL 0-based measure anchor.
- **Why measureIndex is OPTIONAL.** The v2 text records carry NO
  position bytes (§18f: "the section is an unpositioned label list,
  not placed chord objects") — the clean-room rule refuses to invent
  positions, so carry-derived sections stay unpositioned (the
  renderer stacks them above the FIRST system, document order). A
  user-inserted section anchors at the clicked measure; the anchor
  rides the song-wide measure remap (insert shifts, delete drops at
  the deleted measure — the repeats precedent). UNPOSITIONED sections
  survive every measure op (no anchor to shift — `remapEventList`'s
  required-measureIndex contract does not fit; the text remap is
  custom, recorded in operations.ts).
  **AMENDMENT (§22 + §22e review round 2026-12-26):** the "stay
  unpositioned / stacks above the FIRST system" posture is DOUBLY
  superseded — §22 recovered the positions (carry-derived sections
  anchor wherever the file carries a 0x1d/0x39 reference), and the
  owner decision (TablEdit oracle) removed the fallback entirely:
  sections with NO recoverable position render NOWHERE (model/carry
  only — §22e).
- **Chord names stay TEXT.** The AB tokens ("A", "G", "D", "D/F#")
  graduate as text sections — §18f's "no ChordEvents from text"
  decision is unchanged; the §19 owner decision ("they do NOT enter
  the document model") is SUPERSEDED by P5.12 for the text-section
  shape only (the owner report asked for exactly this graduation —
  the lane's premise).
- **Empty text is legal corpus data.** Blackberry Blossom-1 carries
  8 empty text-event bodies (referenced by 0x39 components like any
  other); the model carries them, the renderer draws no line, the
  export round-trips them losslessly. The UI's empty-commit deletes
  a line, but imported empties ride.
- **NUL is refused at the boundary.** The v2 records are
  length-delimited (a NUL byte CAN ride inside the text region); the
  v3 short-string encoding is NUL-terminated (an embedded NUL would
  truncate on re-read). validate.ts flags it; createSetTextsCommand
  refuses it (the forged-command posture); the serializer's
  assertNoNul stays as the last line. The corpus carries none.

### 21b. Carry reconciliation: the model is the single source of truth

- **Import populates the model FROM the carry.** v2: every texts-
  section entry (the hex-exact decode is the carry's own — flag byte
  skipped, `decodeTefString` UTF-8 → latin-1 on the rest) becomes an
  unpositioned TextSection. v3: every text-events body becomes one
  (unpositioned — the positions ride the 0x39 components, which stay
  extras, §21c). The raw spans KEEP riding the import bag (the source
  record — the §18c chord-def precedent: the catalog rides the model,
  the span is the serializer's source).
  **AMENDMENT (§22 + §22e review round 2026-12-26):** "becomes an
  unpositioned TextSection" is superseded — §22 decodes the
  0x1d/0x39 position components into model anchors (ONE entry per
  reference, then the unreferenced bodies unpositioned; the AB pin is
  27-in/27-out, not 11-in/11-out), and §22e removes the
  first-system fallback for the unpositioned remainder.
- **The serializer's rule.** `document.texts !== undefined` (the
  model owns the section): the v3 text-events bodies REGENERATE from
  the model (document order) and the bag's text entries
  (v2-text + v3-text-event-body) are CONSUMED — not re-emitted, not
  carried — with a report warning (the drop must be REPORTED, not
  silent). `document.texts === undefined` (a pre-P5.12 document —
  e.g. a cached record hydrated without a re-import): the LEGACY path
  stands unchanged (v3 bodies spliced verbatim + v2 texts migrated,
  §16b). NO DOUBLE CARRY: a text exists in the file exactly once —
  from the model (P5.12+ document) or from the bag (legacy document).
  Pinned: text-sections.test.ts (AB 11-in/11-out, the edited-text
  round trip, the emptied-list guard, the legacy fallback, the
  app-created document).
- **The explicit-empty-list delta (recorded).** The repeats/key
  precedent collapses an emptied list to an absent field; texts do
  NOT — the serializer's legacy fallback reads `undefined` as "pre-
  P5.12 document — migrate the carry spans", so collapsing a deleted-
  all list would RESURRECT the carry the user deleted. An explicit
  `[]` is legal, kept by every mutation path (createSetTextsCommand,
  the delete-measure kept-list, the store), and means "no text,
  model-owned".
- **Re-importing our own export restores the edited text.** The v2
  import → edit → export writes the model's texts as v3 bodies; the
  v3 re-import populates the model from the bodies; the edited text
  wins (the stale carry is consumed, never resurrected). Idempotent
  after the first pass (the RT-1 posture).

### 21c. What stayed extras-only (recorded)

- **The v3 0x39 position components.** A v3 text event is a BODY
  (content) + 0x39 components (POSITIONS — measure/position + the
  body reference index). The body graduates to the model; the
  components stay extras (splice). Why: the reference index is
  POSITIONAL — regenerating the body list from the model while
  re-splicing stale component bytes couples the two lists' ordering.
  The unedited round trip keeps the index map valid (model order =
  body order); TEXT EDITS preserve it (the list keeps its order);
  DELETIONS shift it — a reference past the model's list end is
  carried + warned (never spliced: the file stays self-consistent,
  IR-1); a mid-list shift is the recorded residual (the component's
  provenance is not tracked back into the model). The positioned-
  annotation RENDERING (text at the component's beat position, the
  §4 catalog's "Verse- G" shape) is a FUTURE lane — it needs the
  component decode into the model, which this lane deliberately did
  not mint (the body list + component splice keep the file honest
  meanwhile).
  **AMENDMENT (§22, owner report 2026-12-26):** the "future lane" is
  THIS lane — the 0x39 decode into model anchors landed with the v2
  0x1d discovery (22a/22d); positioned rendering rides the same
  renderer path for both families.
- **Measure anchors are document-model-only.** The v3 body carries
  CONTENT only — a model-created section's measureIndex does not ride
  the export (writing a synthetic 0x39 component would invent format
  data — the clean-room rule). Re-imported text is unpositioned
  (pinned, honest: text-sections.test.ts).
  **AMENDMENT (§22, owner report 2026-12-26):** the 0x39 components
  are NO LONGER extras-only for positioning — they decode into the
  model anchors (measure + slot), and the serializer REGENERATES them
  from the anchors when the model owns the section (the positions
  come FROM the file, so writing them back is not inventing format
  data — the clean-room rule forbids inventing positions the file
  does not carry, not preserving carried ones). A MODEL-CREATED
  section's anchor rides the export because the user placed it (the
  insert action's clicked measure) — the source file never claimed
  it. Re-imported positioned text keeps its anchor (pinned:
  text-sections.test.ts).
- **The v2 flag byte + trailing byte.** The §16b migration posture
  stands: the re-encoded body drops them (unattributed — corpus-wide
  0x00; the migration already dropped them before P5.12).
- **A P5.12 edit of a pre-P5.12 cached document.** The moment
  `texts` becomes defined, the export consumes the bag's carry — the
  (never-rendered) carry text yields to the model list. The carry
  remains in the device-local import bag; a fresh re-import of the
  original file restores everything. Recorded, transient window.

### 21d. Rendering + editing (the app half — 05 FR-12.7.5)

- **The band.** Between the ruler strip and the chord band; reserved
  ONLY where lines anchor (no clutter — the textless golden geometry
  is untouched: the layout snapshots gained ONLY the empty
  textLines/textBandHeightPx fields). Small italic muted text;
  unpositioned sections stack above the first system; anchored
  sections ride their measure's system at the measure's grid origin;
  lines stack top-down in document order; empty segments render no
  line. Print parity flows (PrintScore = the same SystemView;
  e2e-pinned against the print DOM).
  **AMENDMENT (§22e owner decision 2026-12-26):** unpositioned
  sections NO LONGER stack above the first system — they render
  NOWHERE (model/carry only); anchored sections are unchanged.
  **AMENDMENT (§22f owner ruling 2026-12-26):** the "lines stack
  top-down in document order" shape is superseded by the SHARED-ROW
  model — every anchored section on a system shares the band's row 0
  at its own x; only a section's '\n' segments add rows (segment k at
  row k, stacking downward). See §22f.
- **The UX contract (pinned).** Click a rendered line → textarea at
  its position (font/size matched); Enter commits; Shift+Enter
  newline; Esc cancels; blur COMMITS (judgment call — losing typed
  work to an accidental click-away is worse than committing); an
  empty (whitespace-only) commit DELETES the line (judgment call —
  the menu's Remove row is the other door); identical-text commit
  mints no undo entry. The session (editingTextIndex) is transient
  store state: insert opens it, any other list mutation ends it
  (indices shift), song/track swaps clear it.
- **The menu rows** live in the MEASURE menu (chord-row precedent):
  Insert text line (always; anchors at the clicked measure + opens
  the editor), Edit/Remove text line (gated on a measure-ANCHORED
  line — the §18e first-wins precedent; the unpositioned carry lines
  are click-only — §22e amendment: they are not rendered at all, so
  there is no click target). The note menu carries no text rows (the
  chord-row precedent).
- **LYRICS follow-up (recorded, NOT built).** Per-note lyrics are
  OUT of this lane (the spec line is text sections). Once text
  sections land, a minimal per-note lyrics affordance (the reserved
  `Note.lyric` field, a line below the staff) is the natural next
  step — 03 Q2 still carries it as v2.

### 21e. Pins added (this round)

- text-sections.test.ts: the AB 11-entry model decode + the carry
  still in the bag; the export consumes the carry (11-in/11-out, the
  report warning); the edited-text round trip + idempotency; the
  emptied-list guard; the v3 body decode (WhenTheRoll) + the 0x39
  extras + the index validity; the empty-body corpus data (Blackberry
  Blossom, 8 empties); the dangling-reference guard (Glory, carry +
  warn); the legacy fallback (tab-dooley, texts stripped); the
  app-created document; the texts validation (NUL, upper bound); the
  AB layout above-the-staff geometry pin.
- textLines.test.ts: the band geometry (reserved only where lines
  anchor; stacking; anchoring; empty segments; stale anchors;
  determinism).
- operations.test.ts: createSetTextsCommand (the empty-list delta,
  NUL/measure refusals) + the measure-remap ride (insert shifts,
  delete drops, unpositioned survive).
- editorStore.test.ts: the action/session contract (insert/commit/
  cancel/remove, the double-commit guard, the stale-target no-ops,
  undo/redo, the remap, the swap resets).
- menuItems.test.ts: the row gates.
- tests/e2e/text-sections.spec.ts: insert → render above the staff →
  click-edit → commit → re-render; the print DOM; Esc/empty-commit/
  undo; the menu-row gating.

## 22. Text-position recovery lane (owner report 2026-12-26 — screenshot: extra_problems.png) — v2 0x1d / v3 0x39 text-position components decoded; labels align to their measure like TablEdit

Owner report (screenshot `specs/screenshots/extra_problems.png`): importing
`Ban-AngelineBaker-Bas.tef` renders the 11 text labels as ONE STACKED
BLOCK above the FIRST system (the P5.12 unpositioned fallback), while
TablEdit aligns each label above the measure/note it belongs to. The
P5.12 lane (§21) decoded the v2 text records as an unpositioned label
list (§18f: "[len][flag][text][00] — no position bytes") and the v3
0x39 components as extras-only (§21c). This lane re-checks BOTH claims
at byte level and amends them.

### 22a. Byte-level discovery — where the position lives

1. **The v2 text records carry NO position bytes — §18f stands for the
   RECORDS.** AB's texts section walks to @3522..3619 (components
   @258..3521 = 544×6, repeats 0): every record is
   `[len][00 flag][len−1 text bytes][00 trailing]` — flag and trailing
   are 0x00 for ALL 11 AB records and, re-verified per file, for every
   text record in all 12 v2 corpus files (the §16b "unattributed 0x00
   corpus-wide" reading survives this file: NO file carries position
   bytes inside the record).
2. **The v2 texts section is a SEPARATE block — stream context is
   document order only.** The records sit between the component stream
   and the percussion/chords/rhythms/notes sections (AB: texts end
   @3620, the two 50-byte track blocks follow @3620/@3670 — the §18f
   walk stands). There is no per-record wire-position cursor carrying
   measure information: the only context is the record's index in the
   block.
3. **THE POSITION LIVES IN THE COMPONENT STREAM.** v2 Family B carries
   a dedicated component type for text placement: `0x1d` — the EXACT
   type byte (review round: NOT the lower5=29 family — §22a.4/
   §22e): `[low][high][0x1d][bodyIndex][tail]` — `data[3]` is the
   index into the texts section, and the component's decoded location
   is the (measure, position) anchor. v3 Family A carries the same
   construct as `0x39`: `[loc LE32][0x39][refIndex LE16][tail]` —
   §21c's "POSITIONS — measure/position + the body
   reference index" reading, confirmed byte-exact on WhenTheRoll
   (@1890 `00 54 00 00 39 00 00 00 00 03 00 00` = m2 pos0 → body 0)
   and Blackberry Blossom (all 32 records).
   **TAIL HONESTY (review round 2026-12-26):** the tail is NOT a
   corpus-attested constant — the earlier "the `03` byte and the zero
   tail are the same unattributed constants in both families" claim
   and the "byte-exact on ... Glory" citation are WITHDRAWN. Census:
   v2 `data[4]` = 0x03 on 245/332 refs but 0x00 on 81/88 tab-dooley
   refs and 0x43 on the NKY/TWIW refs (review round 2: the 67 is a
   `data[4]` value, NOT a `data[5]` one — TWIW `data[5]` ∈ {0, 20,
   24} and NKY `data[5]` = 5, both inside the set below); `data[5]`
   varies corpus-wide (0/5/8/10/20/24/25/26 — AYWB 25, Arkansas
   10/26, wildwoodflower 8); v3: ThereIsPower carries
   payload[2]=0x0f on ALL 3 0x39 records, Glory payload[5]=0x02 on
   1 of 3 (the deviating record). The serializer's fixed
   `00 00 03 00 00` tail is a RECORDED NORMALIZATION of those varying
   bytes (§22d) — a degradation, not a lossless re-emit. The bytes
   stay unattributed: never invent semantics, and now never claim a
   constant the corpus does not carry.
4. **The corpus sweep averaged nothing — it misattributed the
   population.** §18f item 5 rejected 0x1d as a text anchor on shape
   alone ("25 components against 11 texts, no 1:1 mapping"). The shape
   is not 1:1 because TablEdit references ONE body MANY times — the
   v3 corpus proves the pattern for chord bodies (Blackberry Blossom
   body 5 "G" referenced 9× — review round: counted 9 (the earlier
   "8×" was an undercount — body 2 referenced 4×).
   **CENSUS RECONCILIATION (review round 2026-12-26 — ONE number,
   ONE definition):** the v2 text-position population is **332**
   components — every EXACT 0x1d type byte in the component streams
   of all 12 v2 corpus files, NO tail filter; the §22b table's
   per-file rows are that population and sum to it exactly
   (25+16+5+128+4+18+27+7+1+88+13+0 = 332). EVERY one has `data[3]`
   in range (`< textsCount`). The two numbers that competed with it
   are reconciled away: **245** was the exact-0x1d population
   FILTERED on `data[4] === 0x03` (a tail-filtered census — the tail
   varies, item 3: tab-dooley 81/88 refs carry 0x00, the NKY/TWIW
   refs 0x43); **767** was the IN-RANGE count under the WRONG
   `lower5 === 29` gate, which over-captured 448 corpus components
   sharing the lower bits (0x7d ×4, 0x9d ×2, 0xbd ×433, 0xfd ×9 —
   435 of them with `data[3]` in range: TWIW alone anchored 399
   instead of 5 — 394× 0xbd data[3]=0 at repeating positions; NKY 35
   instead of 1; OON 5 instead of 0; Arkansas +1× 0x9d; BattleHymn
   +1× 0x9d). The guard now gates on the EXACT type byte (§22d/§22e);
   the 448 variants ride `v2-unknown-component` (IR-1, lossless).
   **The out-of-range sentence, corrected:** of the 780 lower5-29
   family members, 13 have `data[3]` ≥ textsCount (NKY 2, OON 3,
   TWIW 8) — under the old gate they were the "out-of-range
   remainder"; under the exact gate they (and their 435 in-range
   siblings) are unknown-component baggage, never text refs. The
   exact-0x1d population itself carries ZERO out-of-range refs — the
   in-range guard survives as defense, not corpus fact. Files with no
   text references (OON: 2 bodies, 0 refs) stay unpositioned: the
   honest absence — and unpositioned renders NOWHERE (§22e).

### 22b. Corpus evidence — the mapping is not coincidence

| File                         | texts | 0x1d refs | in-range | semantic coherence                                                                                                                                                                                                                                                                    |
| ---------------------------- | ----- | --------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ban-AngelineBaker-Bas        | 11    | 25        | 25       | section markers at the section heads (22c); chord names per chord change                                                                                                                                                                                                              |
| Ban-AmazingGrace             | 8     | 16        | 16       | a 16-measure chord chart on the 9/8 grid: G G7 C G / Em G D D aug / G G7 C C#dim7 / Em D7 C G at m1..m16 — m13's Em sits at pos 32 (slot 1 of 9), not pos 0; body 0 "G" carries 5 of the 16 refs (review round: the earlier enumeration misordered the chart and missed the 9/8 slot) |
| The World Is Waiting         | 5     | 5         | 5        | "Chord Diagrams for 1st Guitar (ms. 1 - 38)" @m0, "for 2nd Guitar (ms. 39 - 135)" @m38 — the bodies' own measure ranges                                                                                                                                                               |
| Arkansas Traveler            | 14    | 128       | 128      | chord bodies (G/C/D) per chord change + "Part A"/"Part A Variation"/"Part B" at the section heads                                                                                                                                                                                     |
| Are You Washed…              | 5     | 4         | 4        | "Verse Solo"/"Chorus Solo"/"Key Of Bb (Capo 3)"/"Bluegrass Tag Lick" at section heads                                                                                                                                                                                                 |
| Ban-BattleHymnRepublic-Mel   | 16    | 18        | 18       | "Pickup Measure" @m0, "Verse- C" @m1, chord names per change                                                                                                                                                                                                                          |
| Ban-LeaningEverlastingArmsBU | 14    | 27        | 27       | "Verse" @m0, "Chorus" @m17, chord names per change                                                                                                                                                                                                                                    |
| Man-NoPowerInTheWater        | 4     | 7         | 7        | key names per change                                                                                                                                                                                                                                                                  |
| Nobody Knows You             | 1     | 1         | 1        | the prose diagram note @m9                                                                                                                                                                                                                                                            |
| tab-dooley                   | 10    | 88        | 88       | chord tokens per change                                                                                                                                                                                                                                                               |
| wildwoodflower               | 5     | 13        | 13       | chord names per change                                                                                                                                                                                                                                                                |
| Out Of Nowhere               | 2     | 0         | 0        | NO refs — the empty body + the URL body stay unpositioned (honest absence)                                                                                                                                                                                                            |

A syncopation/special population would not land its `data[3]` values
on section boundaries that match the label vocabulary ("1st A Part"
where the 8-measure A block starts), nor encode chord names at chord
changes. The §15/§18f "syncopation" reading of v2 0x1d is WITHDRAWN
for the WHOLE lower5-29 family (review round): the exact 0x1d byte is
the text-position component (332/332 in range — the table rows above
are its per-file census); the 448 lower5-29 NON-0x1d variants
(0x7d/0x9d/0xbd/0xfd) ride `v2-unknown-component` (IR-1, lossless).
The old kind (`v2-scale-special-syncopation`) survives only as the
defensive out-of-range 0x1d branch — zero corpus instances.

### 22c. The AB mapping hypothesis vs the owner's expected alignment

The measure structure from the component histogram: intro m0–m1,
A part m2–m9 and m10–m17, B part m18–m25 and m26–m33, ending
m34–m37. **Histogram honesty (review round 2026-12-26):** the paired
8-measure phrases carry IDENTICAL type histograms for 13 of the 16
pairs — the earlier "(identical type histograms)" blanket claim is
withdrawn. The three non-identical pairs: m9≠m17 (m17 carries a 0x26
bit5 note m9 lacks, plus one fewer 0x23), m23≠m31 (m23 carries a
0x0), m25≠m33 (m25 carries the 0x26/0x23 composition m33 lacks). The
`0x26` population is NOT a B-part-exclusive marker: it starts at m17
(the LAST A measure) and spans m17..m30 with gaps (absent
m23/m24/m31/m32/m33). The 0x1d refs
land exactly on it:

| label      | body idx | refs (measure, pos → slot)                     | owner expectation                                                               |
| ---------- | -------- | ---------------------------------------------- | ------------------------------------------------------------------------------- |
| Kickoff    | 4        | m0 pos0                                        | "near the head" ✓                                                               |
| 1st A Part | 6        | m2 pos0                                        | A section starts ✓                                                              |
| 2nd A Part | 7        | m10 pos0                                       | second A ✓                                                                      |
| 1st B Part | 8        | m18 pos0                                       | B section starts ✓                                                              |
| 2nd B Part | 9        | m26 pos0                                       | second B ✓                                                                      |
| Ending     | 10       | m34 pos0                                       | ending starts ✓                                                                 |
| A          | 0        | m8/m16/m24/m32 pos128, m37 pos4                | opening chord name, per change                                                  |
| G          | 1        | m5/m13/m21/m29 pos0, m36 pos128                | opening chord name, per change                                                  |
| D          | 2        | m6/m9/m14/m17/m22/m25/m30/m33 pos0, m37 pos132 | opening chord name, per change                                                  |
| D/F#       | 3        | NONE                                           | renders NOWHERE (owner decision §22e — created-but-unplaced; stays model/carry) |
| Basic      | 5        | NONE                                           | renders NOWHERE (owner decision §22e — created-but-unplaced; stays model/carry) |

The slot column is the house conversion `floor(position × slots /
nativeGrid)` (document-builder's onset formula): 4/4 → 256-unit
native grid, 16 slots: pos 128 → slot 8 (beat 3), pos 132 → slot 8,
pos 4 → slot 0.

### 22d. Decisions (recorded before the code, per the lane's discipline)

- **The guard.** A v2 `0x1d` component with `data[3] < textsCount`
  (and textsCount > 0) is a text-position reference: kind
  `v2-text-position`, detail {referenceIndex, measure, position}.
  The out-of-range remainder keeps `v2-scale-special-syncopation`.
  v3 `0x39` refs with `referenceIndex >= bodies.length` stay
  extras-only + an import warning (source-dangling — never anchored).
  **REVIEW-ROUND AMENDMENT (§22e):** the gate is the EXACT type byte
  `0x1d` — the `lower5 === 29` branch over-captured 448 corpus
  variants (0x7d/0x9d/0xbd/0xfd; §22a.4 census). The non-0x1d
  variants ride `v2-unknown-component` (IR-1); the out-of-range 0x1d
  branch is defensive only (zero corpus instances — every exact 0x1d
  ref is in range).
- **Model shape.** ONE TextSection PER REFERENCE (reference stream
  order), then the UNREFERENCED bodies in body order (unpositioned).
  One body referenced N× renders N× — the TablEdit shape (v3 chord
  bodies prove it). A single entry per body with a first-ref anchor
  would drop the other N−1 placements; an anchors[] list would
  re-shape the store/operations contract the lane must not touch.
  `slotOffset` (NEW, optional) carries the within-measure slot when
  the stream gives it honestly; absent = the measure grid origin.
- **Unpositioned remainder.** Only records with NO recoverable
  position stay unpositioned (AB: D/F# + Basic; OON: both bodies) —
  the first-system fallback stands for them (honest).
  **SUPERSEDED (§22e owner decision 2026-12-26):** the fallback is
  REMOVED — unpositioned bodies render NOWHERE (model/carry only;
  lossless re-import restores them; the placement surface is the
  recorded follow-up). The model shape below is unchanged (the
  unreferenced bodies still populate the list + the export).
- **Serializer.** When the model owns the section: bodies regenerate
  from the model in CANONICAL order (anchored sections in model
  order, then unpositioned in model order — a STABLE partition: the
  relative order inside each bucket is what the renderer stacks, so
  the partition is render-equivalent) AND the 0x39 components
  REGENERATE from the anchors (reference index = the CANONICAL body
  position, so the re-import's reference stream reproduces the same
  order — export→import→export is byte-stable from the FIRST pass;
  an interleaved model order would otherwise drift once through the
  round trip) (`[loc LE32][0x39][refIndex LE16][00 00][03][00 00]`,
  loc = encodeV3Location(measureWholeStart, slot→position grid,
  string 0, totalStringCount)); the stale `v3-text-event` spans are
  CONSUMED (counted in the consumption warning — no double carry).
  The 0x39 string field is written 0: the model anchor carries no
  string and the field does not affect placement (RECORDED
  degradation; the corpus v2 str values ride the consumed spans in
  the report). Legacy path (texts ABSENT): spliced verbatim, unchanged.
  **REVIEW-ROUND AMENDMENT (§22e):** the fixed `00 00 03 00 00` tail
  is a RECORDED normalization, NOT a corpus-attested constant (the
  tail census: §22a.3 — ThereIsPower payload[2] 0x0f→00 on all 3
  records, Glory payload[5] 02→00 on 1 of 3; v2 data[4]/data[5] vary
  corpus-wide). PERFORMANCE NOTE (review round): the anchor
  slot→position re-encode can shift a position by one grid unit on
  odd signatures — 9/8 has 18 positions / 9 slots, so pos 17 decodes
  to slot 8 (the import floor drops the half: 17×9/18 = 8.5) and
  re-encodes to pos 16. HARMLESS: slots are the layout currency (the
  model carries the slot, not the position), and byte-stability is
  pinned (the re-import decodes pos 16 back to slot 8 — the round
  trip converges after the first pass).
- **The dangling-0x39 guard, amended posture.** The guard's contract
  ("never splice a reference past the body list; the file stays
  self-consistent") is now preserved BY CONSTRUCTION: model-owned
  exports regenerate in-range references; legacy exports carry the
  source bytes verbatim (self-consistent by definition). The stale-
  span consumption replaces the stale-span splice; the source-dangling
  warning moves to import.
- **v2 slot-grid simplification (residual).** The v2 native position
  decodes on the INITIAL signature's grid (the parser's own
  decodeV2Position contract); the slot conversion uses the anchor
  measure's signature for the slot side. A mid-song signature change
  before a text anchor is the recorded residual (the corpus carries
  none for text anchors).
- **Pins.** text-sections.test.ts (the AB 25-ref + 2-unpositioned
  decode, the v3 0x39 anchoring, export→import→export byte-stability
  on AB, re-import anchor restoration, the legacy fallback, the
  explicit-empty guard, NUL refusal); textLines.test.ts (positioned
  x = measure grid + slot offset; no system-1 stack for positioned);
  corpus-sweep extras counts unchanged (kind reassignment, count
  stable); the goldens for tab-dooley + WhenTheRoll regenerate (the
  0x39 population changes); tests/e2e-sync/tef-import-export.spec.ts
  gains the AB proof (line x near its measure's x, stacked block gone,
  print parity).
  **REVIEW-ROUND pins (§22e):** textLines.test.ts (unpositioned
  sections produce NO lines + reserve no band — the fallback pin is
  replaced by the not-rendered pin); text-sections.test.ts (AB
  opening system = Kickoff only; D/F# + Basic render nowhere;
  the exact-0x1d CI census pins — anchored counts TWIW=5, NKY=1,
  OON=0, Arkansas=128, BattleHymn=18 + the 448-variant
  unknown-component census); v2-golden.test.ts (Arkansas unknown
  population = 0x0 + 0x9d); tests/e2e-sync/tef-import-export.spec.ts
  (AB canvas = exactly the nine placed labels' 25 lines, no stacked
  block; the six-system proof stays; print parity).

### 22e. Review round (2026-12-26, on commit 05e9d86) — owner decision + review closures

Two sources amended this lane: the OWNER DECISION (TablEdit oracle)
and the review 🔧 list. The inline amendments above carry the
corrected claims; this section is the round's ledger.

- **OWNER DECISION — unpositioned text renders NOWHERE.** Verbatim
  intent: "if there is no position information then the text is not
  displayed. in tabledit the text lines have their own edit window and
  they get placed in certain points in the song so what you're seeing
  is text that was created but never placed with the D/F#" — i.e. the
  first-system fallback stack for UNPOSITIONED bodies was WRONG per
  the oracle: created-but-unplaced text bodies render NOWHERE on the
  canvas or in print. They stay in the model + carry (LOSSLESS —
  re-import restores them; editing them once they gain a position
  works). Concretely: AB's D/F# + Basic vanish from the canvas; OON
  (0 refs after the guard fix) renders nothing; TWIW/NKY's
  unreferenced bodies likewise. The fallback stack is REMOVED
  (layoutTrack.ts — `layoutSystemTextLines` skips unpositioned
  sections; the band pre-pass counts anchored sections only);
  specs 03/05 + §21a/§21b/§21d carry the wording deltas. The pins
  swap: fallback pins → not-rendered pins (list above).
- **FOLLOW-UP RECORDED (NOT built this round):** a text-line
  list/placement surface — TablEdit's text-edit-window analogue —
  where created-but-unplaced lines can be edited and PLACED (given a
  measure/slot anchor, after which the existing rendering + inline
  editing path takes over). Until then unpositioned bodies are
  import-only content: visible in the model + the export, invisible
  on the canvas.
- **GUARD (ship-blocker) — exact type byte.** Fixed: `type === 0x1d`
  (the v3 side already gated on exact `0x39` — confirmed). The
  §22b table rows ARE the exact-byte population: they reproduce
  332/332 (the per-file census in §22a.4); the code and the table now
  tell ONE story. CI pins the anchored counts (TWIW=5, NKY=1, OON=0,
  Arkansas=128, BattleHymn=18) so the next over-capture dies in CI.
- **CENSUS:** reconciled — 332 (exact 0x1d, all in range) is THE
  population with ONE definition; 245 (tail-filtered) and 767
  (lower5 gate) are reconciled away in §22a.4; the "zero
  out-of-range" sentence now describes the real population (13 of
  the 780 lower5-29 family members have data[3] ≥ textsCount; they
  ride v2-unknown-component).
- **SHAPE-CLAIM HONESTY:** (a) the tail is NOT corpus-attested — the
  serializer's fixed tail is a RECORDED normalization (§22a.3/§22d);
  (b) the Glory "byte-exact" citation is corrected (1 of 3 records
  deviates — payload[5]=0x02; ThereIsPower deviates on all 3 —
  payload[2]=0x0f); (c) Blackberry body 5 "G" is ×9 (counted 9 — §22a.4), not ×8; (d) §22c histogram claims corrected (13/16
  pairs identical — m9≠m17, m23≠m31, m25≠m33; the 0x26 population
  spans m17..m30 with gaps, starting in the A part); (e) the
  AmazingGrace row corrected (16 tokens, the real sequence — the
  earlier enumeration misordered the chart — and Em@m13 sits at pos
  32 → slot 1 on the 9/8 grid, not pos 0).
- **PERFORMANCE NOTE:** the v3 anchor slot→position re-encode can
  shift a position by one grid unit on odd signatures (9/8 pos 17 →
  slot 8 → pos 16) — harmless (slots are the layout currency; the
  round trip converges after the first pass; byte-stability pinned).
  Recorded in §22d, not a defect.
- **Suite:** lint + typecheck + unit (vitest) + build green; the
  e2e-sync AB proof carries the not-rendered census.

- **Figure population labels (§22 review round 2).** The ThereIsPower
  golden-churn figures are quoted with their population: **615** =
  old-golden → new-golden ROUND delta on the TIP artifact (596
  component-region bytes + 19 text-events bytes); **2145** = TIP
  source → new-golden CUMULATIVE drift (2089 + 56). The "kind-aligned
  83" figure is DROPPED: neither reviewer could reproduce it from any
  natural alignment metric — a number nobody can derive does not
  ride in the record.

### 22f. Owner ruling (2026-12-26) — placed text shares ONE vertical row per system (TablEdit row model); linebreak rows only where entered

OWNER VERBATIM: **"each text line is on its on row... in tabledit these
all get the same vertical row unless a text line is entered has a
linebreak within it."** — i.e. the P5.12/§22 rendering stacked every
anchored section on its OWN row within the system band; TablEdit puts
ALL placed text on ONE shared vertical row (at their x positions), and
an extra row appears only where a text line's own content carries an
explicit line break ('\n').

- **The shared-row model.** All anchored sections on a system render
  at the SAME baseline row (row 0 of the band), at their x positions
  (measure gridX + slotOffset × slotWidth — the §22 anchoring math is
  UNCHANGED). A section's '\n' segments stack DOWNWARD from row 0:
  segment k sits at row k. Unpositioned sections still render NOWHERE
  (§22e — untouched by this ruling).
- **Band-height rule.** Band height = the MAX segment-count across the
  system's sections × row height (the tallest section sets it — never
  the SUM; the pre-ruling sum-of-sections shape is what stacked them).
  The layout pre-pass and `layoutSystemTextLines` still share ONE rule
  (anchored-to-this-system sections only), so the band height and the
  line list can never disagree.
- **Overlap-as-placed decision (recorded).** Same-x sections overlap
  AS PLACED — the owner's placement is TablEdit's too, so the layout
  deliberately does NOT nudge duplicates apart (a nudge would invent a
  position neither the file nor the owner asked for). Recorded in
  layoutTrack.ts + metrics.ts + 05 FR-12.7.5.
- **Inline editor + anchor geometry.** The editor anchors at the
  section's FIRST rendered line — under the row model that is row 0
  (the shared baseline), the band top. Unchanged semantics; the
  stale-session/null-anchor doors (EditorCanvas's belt-and-braces
  effect) are untouched.
- **Print parity.** PrintScore renders the same SystemView — the row
  model flows to print without extra work (the existing print pins
  verify).
- **Pins.** textLines.test.ts (band height = max('\n' rows) × row
  height — the formula carries NO paddings (review round 2) — on a
  synthetic two-section system, one with '\n'×2, one plain —
  plus the shared-baseline and same-x overlap-as-placed pins); the AB
  core proof (text-sections.test.ts: one shared baseline y per system,
  band = one row where reserved); tests/e2e-sync/tef-import-export.spec.ts
  (the six-system proof becomes the one-row-per-system proof — shared
  baseline y for sections on the same system); tests/e2e/text-sections.spec.ts
  (the '\n' pin: insert text with an embedded newline via the inline
  editor → two rows visible, the band grows by one row). Layout
  goldens: UNCHANGED (the golden documents carry no text — the band
  fields were already empty/zero; the shrink lands only on text-bearing
  systems, pinned at unit level).

## 23. v2 effect-slot retirement lane (owner report 2026-12-26 — "Let ring"/"Slap" on Ban-AngelineBaker-Bas that TablEdit does not show) — AMENDED by §23f (owner cross-check answer, same day): the data[5] retirement STANDS; data[4] is the GESTURE byte (hammer-on/pull-off/slide/brush restored); the §12 effect table was a v3 projection, retracted for everything but the confirmed gesture set — FURTHER AMENDED by §23g (owner oracle answer, brush lane): the brush glyph draws across the stack strings (FR-12.6.8)

**OWNER QUOTE (verbatim intent):** "on that same imported song
[BAN-AngelineBaker-Bas.tef] I'm seeing 'Let ring' and 'Slap'
techniques used that I don't see when opening the file in Tabledit.
Were those added automatically during import on our side? If so, did
the file have that content in it?" — the owner is the TablEdit oracle:
for the glyphs the projection rendered, **TablEdit shows none of them**
(let-ring and slap are NAMED in the report; the remaining data[4]
attributions are INFERENCE pending the owner's cross-check, §23e —
**THE CROSS-CHECK ARRIVED: §23f — the data[4] GESTURE reading is
RESTORED on the owner's answer; the data[5] retirement stands**). This section is the
second half of the §15c amendment's "open verification item": the
owner's measure-1 reading (2026-12-24) named the hammer-on gesture but
was SILENT on the data[5]-derived glyphs; the lane recorded "if the
owner's TablEdit shows NO glyphs there, the data[5] → effect2/3
attribution for the Ban-*/AYWB writer dialect is wrong too and this
amendment grows a second half." The owner has now spoken.

### 23a. The byte archaeology — what data[4]/data[5] REALLY are

The v2 note component is 6 bytes: `[loc LE16][type][duration/dynamics]
[data4][data5]`. The P2.6 decode read data[4] as effect1 (full byte,
0..15) and data[5] as effect2/effect3 (nibbles) — the §12 claim
"duration/dynamics/effect tables numerically identical to v3". That
claim's actual provenance (traced this round): the reference tef2
reader's own comment says the v2 effect tables were "verified against
TuxGuitar's own tef2 TESongParser.applyTechniques" — i.e. the
semantics were checked against TUxGUITAR'S READING of the format,
never against TablEdit (the writer AND the owner's oracle). It was a
v3 projection that survived because nothing in the corpus refuted it
until this report.

**Corpus histograms (all 13 v2 files, note components, component
space):** the decisive structural facts —

1. **The Ban-\*/AYWB dialect signature:** in the five Ban-* lesson
   packs + AYWB, `bit5(type) ⟺ data[5] ≠ 0` holds with ZERO
   exceptions (AB 204/204, AmazingGrace 124/124, BattleHymn 202/202,
   Leaning 222/222, AYWB 65/65) and data[5] lives in the tiny set
   {01, 02, 03} (+ AYWB's 06/0c/12). A fret-offset reading would not
   care whether bit 5 is set; an effect byte would not be perfectly
   gated by a TYPE flag either. The writer treats data[5] as
   conditional metadata, not as an effect slot.
2. **The 0x02 periodicity finding (the task's clue — AB):** the 40
   notes with data[5]=0x02 are NOT performative. 39/40 sit on ONE
   string (track 0 "Banjo Solo", file string 1 = the owner's 2nd
   string, B3), mostly fret 1; positions are eighth-grid-locked
   (only even sixteenths: 0/2/4/8/10/12 — there is no sixteenth 16
   inside a 4/4 measure); the population fires in
   30 of 38 measures at a regular component cadence (~11 components
   ≈ one per measure on the two-track stream). The 0x03 population is
   string-locked even harder (ALL 63 on file string 0), 0x01 spreads
   over strings 1-4 but is fret-0-heavy (73/101 open). It tracks
   STRINGS and MEASURES and BEATS — not chord changes (AB carries NO
   chord objects, §18f — its chord names are text entries), and not
   performance.
3. **The same structural signature across the corpus:** TWIW's 504
   "staccato" notes (data[5]=0x07) land at THREE positions only
   (4/12/8 — the backbeat) across 123 measures; its 462 "let-ring"
   notes lock to track 2 ("5-String Banjo" — of the 462 data[5]=0x01
   notes, 430 sit on track 2 and 32 on track 0 (Electric Guitar); the
   census's let-ring total 486 includes 24×0x51 on track 0). OON's
   164 "staccato" notes
   land at 5 positions (132 of them at 4/12); its "roll"×10 all at
   position 0. Man-NoPower's data[5]=0x60 AND 0x80 populations land
   on EVEN sixteenths only (beat-locked). tab-dooley's 272
   "dead-note" notes split PERFECTLY evenly across 3 mandolin strings
   (68 each). AYWB's 42 "slap" notes all sit on file string 0. A
   performative technique population does not look like any of this.
4. **data[4] tells the same story at smaller scale:** the Ban-*
   dialect's data[4] ∈ {01,02,03,05} (the hammer-on/pull-off/slide/
   brush attributions) — the owner's §15c TablEdit reading named the
   hammer-on GESTURE (fret 0→1 on one string — which the note
   sequence carries), but the current oracle report states TablEdit
   shows NO techniques on the file. Under the retraction, data[4]
   rides unattributed too (see 23c — the census flags every file's
   change for the owner's cross-check).
   **SUPERSEDED (§23f, owner cross-check answer): the cross-check
   arrived — the owner's TablEdit DOES show the hammer-on/pull-off/
   slide/brush gesture families in this file. data[4] is the GESTURE
   byte: the four values above attribute (the full 0..15 §12 reading
   stays retracted — the non-gesture values ride unattributed).**

**VERDICT (clean-room rule applied: do not invent — and do not keep
attributing on projection alone):** v2 Family B note components carry
NO attributed effects. data[4]/data[5] are UNATTRIBUTED note bytes —
writer-side structural metadata (candidates recorded, NOT applied:
lesson-pack fingering/stroke/rhythm annotation — §10 lists "fingering/
stroke" as a v3-family field; the Ban-* dialect's string/beat-locked
{01,02,03} populations are consistent with a right-hand finger/stroke
marker system, but nothing in the corpus or the reference pins it —
the semantics stay UNATTRIBUTED, the §16b posture).
**AMENDED (§23f, owner cross-check answer — the verdict split in
two):** the data[5] half of the verdict STANDS (the owner's TablEdit
shows no ghost notes/let rings/slap; the structural signature stands);
the data[4] half is SUPERSEDED — the owner's answer names the four
gesture families in the report file, so data[4] ∈ {0x01,0x02,0x03,
0x05} attributes as hammer-on/pull-off/slide/brush (a GESTURE byte,
not an effect byte — the non-gesture values stay unattributed).
The §12 "effect
tables numerically identical to v3" claim is SUPERSEDED for the effect
slots (duration/dynamics stay numerically identical — those were
owner-verified independently); the §15c effect-attribution paragraph
("data[5] stays the effect2/effect3 byte") is RETRACTED. The v3
(Family A) effect vocabulary is SEPARATE and ATTESTED (gt fixtures +
§13 owner pull-off verification + the P3.2/P5.9 pins) and stays
untouched — P5.9's v3 pins do not move.

### 23b. The census — before/after technique counts per corpus file

BEFORE = the old §12-projection attributions (the retired
TECHNIQUE_PINS entries); AFTER = the §23 decode (zero for every v2
file — the data[4]/data[5] bytes ride the v2-note-flags extras
hex-exact). The v3 files are unchanged (their pins never moved). Files
whose technique RENDERS changed are marked ⚠ for the owner's TablEdit
cross-check (no other file has a recorded technique oracle — the
owner's report names AB only).

| v2 file                                                                                                                                                        | BEFORE (retired attributions)                                                                                        | AFTER            |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Ban-AngelineBaker-Bas ⚠                                                                                                                                        | let-ring 87, rasgueado 53, slap 40, hammer-on 21, pull-off 4, slide 2, brush 1                                       | ZERO             |
| Ban-AmazingGrace ⚠                                                                                                                                             | rasgueado 42, slap 37, let-ring 29, brush 13, hammer-on 9, slide 4, pull-off 2, dead-note 1                          | ZERO             |
| Ban-BattleHymnRepublic-Mel ⚠                                                                                                                                   | slap 61, rasgueado 58, let-ring 83, brush 1                                                                          | ZERO             |
| Ban-LeaningEverlastingArmsBU ⚠                                                                                                                                 | rasgueado 67, let-ring 84, slap 58, slide 9, hammer-on 5, pull-off 1                                                 | ZERO             |
| Are You Washed In The Blood Beginner Banjo ⚠                                                                                                                   | slap 46, slide 14, hammer-on 6, pull-off 3, rasgueado 3                                                              | ZERO             |
| Nobody Knows You ⚠                                                                                                                                             | staccato 125, let-ring 38                                                                                            | ZERO             |
| Out Of Nowhere ⚠                                                                                                                                               | staccato 164, roll 10, let-ring 14, pull-off 2, choke 1                                                              | ZERO             |
| The World Is Waiting ⚠                                                                                                                                         | staccato 504, let-ring 486, slap 3, pull-off 4, brush 2, rasgueado 1, roll 1, palm-mute 1                            | ZERO             |
| tab-dooley ⚠                                                                                                                                                   | dead-note 272, slide 14, pull-off 12, hammer-on 3, bend 2, ghost-note 1, choke 1                                     | ZERO             |
| wildwoodflower ⚠                                                                                                                                               | slide 11, let-ring 11, hammer-on 6, pull-off 3, brush 2                                                              | ZERO             |
| Man-NoPowerInTheWater ⚠                                                                                                                                        | natural-harmonic 23, slide 9, hammer-on 2, pull-off 2, brush 1                                                       | ZERO             |
| Arkansas Traveler                                                                                                                                              | (none — data[5] values sit outside the effect2 table: high bit ≥ 128 plus ONE 0x0e note; already unattributed)       | ZERO (unchanged) |
| synthetic/synthetic-techniques-v2 ⚠                                                                                                                            | vibrato/tremolo-bar/tap/roll/natural-harmonic/artificial-harmonic/let-ring/bend/bend-release/slide/dead-note ×1 each | ZERO             |
| (v3 files: WhenTheRoll, Desperado, Glory, ThereIsPower, leaning, mountain_music, unclouded_day, are_you_washed, Blackberry Blossom, gt fixtures, synthetic-v3) | unchanged — attested v3 vocabulary                                                                                   | unchanged        |

### 23c. The fix + serializer posture (recorded: CARRY)

**AMENDED by §23f (owner cross-check answer, 2026-12-26): this
subsection records the RETIREMENT lane's posture — the data[4] half
is superseded (the gesture byte attributes + re-encodes v3-native;
the carry counts below are the retirement-lane numbers, §23f carries
the restored ones). The data[5] half stands.**

- **Decode (core/tef/v2.ts):** the effect-attribution block is gone —
  data[4]/data[5] never reach the model. Every note carrying a
  non-zero data[4]/data[5] byte or the type-bit-5 flag rides a
  v2-note-flags extras entry (detail: `unattributedNoteBytes`
  `data4=0xNN data5=0xNN` tokens + `typeBit5`), raw span hex-exact
  (IR-1). Per-file warning: the bit-5 warning stays (§15c); a new
  effect-retirement warning reports the data[4]/data[5] population
  (never silent). Percussion-track notes keep their v2-percussion-note
  path (untouched).
- **Serializer:** v2→v3 migration re-encodes notes from the model —
  with no effects attributed, the v3 stream emits NO effect-slot bytes
  (b1/b3 zero) for v2-originated notes: "stop emitting effect bytes
  the source never meant" (the source never meant them — §23a). The
  raw bytes ride the carriedExtras channel hex-exact (the §16b CARRY
  posture — recorded; they cannot be re-spliced into a v3 stream).
- **Goldens/ER-1 (regenerated, byte-diff verified effect-slots-only):**
  golden-tab-dooley-familyB + er1-family-b-tab-dooley: 305 differing
  bytes = 304 effect1 + 1 effect2 slot zeroed (the retired
  attributions; nothing else moved); golden-synthetic-techniques-v2:
  11 differing bytes = 10 effect1 + 1 effect2 (the two §15b high-bit
  notes were already unattributed — their b1 bytes were already 0).
  The ER-1 owner re-open check for er1-family-b-tab-dooley is OUTSTANDING
  (ER1-CHECKLIST.md updated; the other three artifacts unchanged since
  the 2026-12-21 pass).
- **Round-trip byte-stability re-proven:** the RT suite (FAMILY_B
  files incl. AB) — document equality + byte idempotency after the
  first pass — green; the technique-roundtrip v2 carry block pins
  per-file carry counts (88/11/137/208/203/224/61/1840/1819/2804/305/
  426/13) + zero techniques on the re-imported v3 stream.

### 23d. Pins added/changed (this round)

**AMENDED by §23f (owner cross-check answer, 2026-12-26): the pins
listed below are the retirement lane's — §23f moved them (the v2
gesture census restored, the AB pin 208→204 flags, the carry counts
re-pinned, e2e test 11 inverted to the gesture census). §23f's "Pins
(this round)" section carries the current record.**

- corpus-sweep.test.ts: TECHNIQUE_PINS now v3-only (the 12 retired v2
  entries moved to V2_RETIRED_TECHNIQUE_CENSUS — the BEFORE side of
  the census); NEW: the v2 zero-technique sweep (every retired file
  decodes to zero effects) + the named AB zero-techniques pin (208
  v2-note-flags entries, 204 type-bit-5); PINS extras/warnings counts
  updated for the 13 v2 files (the carry growth + the new warning).
- v2-golden.test.ts: AB measure-1 pins — the note-for-note owner
  reading UNCHANGED on string/fret/duration/onset; every effect now
  undefined (the comment carries the §23 record); Man-NoPower flag
  entries 60→61 (the data[4]-only note); NKY 1840-entry pin re-pointed
  at the new detail key.
- technique-fixtures.test.ts: the synthetic-v2 section pins the CARRY
  side (13 entries, data4=0x0a/data5=0x01/data4=0x8a/data4=0x20/
  data4=0x0d+data5=0x02 tokens; one warning) — the fixture FILES stay
  as generated (tools/ untouched); the v3 fixture pins untouched.
- technique-roundtrip.test.ts: preservation loop v3-only; NEW v2 carry
  block (13 files × {zero techniques on decode + carry count + zero
  techniques on the re-imported v3 stream}).
- extras.test.ts / serializer-roundtrip.test.ts: detail-key re-points +
  tab-dooley carry census (1→305 note-flags).
- e2e (tests/e2e-sync/tef-import-export.spec.ts, test 11): AB canvas
  shows ZERO [data-technique] glyphs — the owner's exact words pinned
  (no let-ring, no slap) + the 25-line text census sanity (the zero is
  not a blank canvas).
- P5.9 v3 pins: UNTOUCHED (p59-vocabulary-carry, techniqueShowcase,
  techniques.test, menuItems — app-side glyph/menu surfaces stay; the
  glyphs stay; only the v2 DECODE feeding them changed).

### 23e. Residuals (recorded, not blocking)

- **What data[4]/data[5] REALLY encode stays UNATTRIBUTED.** The
  structural evidence (23a) rules out the effect reading; the
  positive semantics (fingering? stroke? beat/rhythm annotation?) are
  a writer-dialect question with no oracle yet. Owner cross-check
  available: the Ban-* lesson packs' authoring tool (if the owner has
  one) or a TablEdit-entered v2 file with a known fingering/stroke
  mark. Clean-room rule: record-and-park. **AMENDED (§23f): the
  owner's cross-check answer arrived and split the question — data[5]
  stays unattributed (the retirement stands); data[4] is the GESTURE
  byte for the confirmed set {0x01,0x02,0x03,0x05} (hammer-on/
  pull-off/slide/brush — the owner's TablEdit shows those four
  families in the report file). The non-gesture data[4] values
  (tab-dooley's 0x0f×272, the high-bit populations) stay parked.**
- **The data[4] attributions die with the rest** (AB's hammer-on ×21
  etc.) — the owner's §15c reading named the hammer-on GESTURE; the
  current report names let-ring and slap as absent from TablEdit; the
  remaining data[4] attributions are inference pending that
  cross-check. The census flags every changed file for the owner's
  cross-check; if the
  owner reports a v3 file (or a v2 file) where TablEdit DOES show
  techniques that now render bare, that is a new report, not a revert
  (the byte evidence stands: the populations are structural).
  **SUPERSEDED (§23f): the cross-check arrived — the owner's TablEdit
  DOES show hammer-ons, pull-offs, a slide (4→2) and a brush. The
  data[4] GESTURE attributions are RESTORED (h21/p4/s2/b1 in AB — the
  retired census's data[4] histogram was exactly
  {0x01:21, 0x02:4, 0x03:2, 0x05:1}); the data[5] derivations stay
  retired. See §23f for the full record + the spot-check decode.**
- **v2→v3 export of a v2-originated document carries the technique
  bytes OUT of the file** (carry channel + warning) — TablEdit opening
  the export shows no techniques (matching the source's TablEdit
  rendering — the whole point); the ER-1 re-open confirms the file
  still opens clean. **AMENDED (§23f): the data[4] GESTURES are the
  exception — they re-encode v3-NATIVE through the effect1 slot (codes
  1/2/3/5 — all four exist in the v3 vocabulary), so the gestures
  survive the migration IN the file; the data[5]/bit5/non-gesture
  data[4] remainder keeps the carry posture.**
- The synthetic-v2 fixture's technique coverage role is retired with
  the decode (the fixture stays as carry material; the v3 fixture
  carries the attested vocabulary coverage). **AMENDED (§23f): the
  fixture's data[4]=0x03 note attributes a slide again (the gesture
  reading is restored); the other vocabulary bytes stay carry
  material.**

### 23f. §23 AMENDMENT (2026-12-26 owner cross-check answer): data[4] is the GESTURE byte — hammer-on/pull-off/slide/brush restored per the owner oracle; data[5] retirement STANDS

**OWNER QUOTE (verbatim, the cross-check answer — the owner is the
TablEdit oracle):** "in that song in Tabledit I see hammer-ons and
pull-offs but I don't see any ghost notes, let rings, or slaps. On
the last measure of the Banjo Solo there is a slide from 4 to 2 and
then a brush across the strings with the top string also hammering-on
with that brush stroke."

Read as the spec, the answer splits the §23 retirement in two:

1. **data[5] retirement STANDS.** No ghost notes / let rings / slaps
   in TablEdit — confirmed absent. The bit5⟺data[5]≠0 structural
   signature (§23a) stands; the data[5] → effect2/3 retraction stands;
   every data[5]-derived attribution (let-ring ×486 TWIW, slap ×61
   BattleHymn, staccato ×504 TWIW, …) stays ZERO. The extras carry is
   unchanged.
2. **data[4] is NOT dead.** TablEdit shows hammer-ons, pull-offs, a
   slide (4→2) and a brush in the report file. The retired census's AB
   data[4] histogram was exactly {0x01×21, 0x02×4, 0x03×2, 0x05×1} and
   the retired mapping named them hammer-on/pull-off/slide/brush — the
   owner's description matches those four gesture families existing in
   this file. The reading is re-derived as a GESTURE byte (NOT the §12
   effect byte):

   | data[4] | gesture   | v3 effect1 code (same code space) | AB census |
   | ------- | --------- | --------------------------------- | --------- |
   | 0x01    | hammer-on | 1 (HammerOn)                      | ×21       |
   | 0x02    | pull-off  | 2 (PullOff)                       | ×4        |
   | 0x03    | slide     | 3 (Slide)                         | ×2        |
   | 0x05    | brush     | 5 (Brush)                         | ×1        |

   **The byte evidence:** the v2 gesture values live in the SAME code
   space as the v3 effect1 table for the gesture families
   (EFFECT1_NAMES: NoEffect1/HammerOn/PullOff/Slide/Choke/Brush… —
   AB's data[4] population is exactly {1,2,3,5}: the gesture codes, no
   others; the corpus's Ban-*/AYWB/Man-NoPower/tab-dooley/
   wildwoodflower gesture files carry the same four values and nothing
   else in-set). The v3 vocabulary has all four (h/p/slide are effect1
   codes; brush is effect1 code 5), so the v2→v3 serializer re-encodes
   them NATIVELY through the effect1 slot — the gesture survives the
   migration IN the file, not just in the carry. The decode table is
   `V2_GESTURE_MODEL_MAP` (tables.ts); the decode attributes the
   gesture on `Note.effect` (the technique fields as they exist
   post-P5.9 — no new model field; see the edge resolution below).

   **Gesture semantics (verified against the owner's description, NOT
   against fret deltas):**

   - hammer-on/pull-off target = the FOLLOWING note on the SAME string
     at ANY interval. The reviewer's "fret+1 target" test that killed
     19 of AB's 21 hammer-on candidates is REFUTED with the interval
     argument: the owner's OWN spot-check instance (m37, below) is a
     0→2 hammer-on (+2), and the corpus interval census is
     hammer-on +1×15 / +2×37, pull-off −1×7 / −2×20 — 57 of 79 h/p
     targets are not fret±1. AB's 21 candidates split 2× +1 (m0/m1 —
     the measure-1 reading the owner named originally, "2nd-string
     hammer-on 0→1") + 19× +2: the 19 the fret+1 test killed are
     exactly the ones the owner's bytes support.
   - slide = the carrier note slides to the following same-string note
     at a DIFFERENT fret (the owner's "slide from 4 to 2" spot-check).
   - brush = the strum/brush mark on the stack (the P5.9 disposition
     reads a strum as the chord stack — "strum marks are read as the
     chord stack (the simultaneous stack is already notated)"; the
     owner's "brush across the strings" confirms brush exists as a
     gesture).

   **The decode attributes the gesture UNCONDITIONALLY on the byte**
   (the byte is the writer's statement; the family is owner-confirmed):
   a link with no joinable target degrades to the layout's documented
   letter-only marker (v1 corner, techniques.ts) — it is not
   un-attributed. The corpus census found ZERO candidates that
   contradict: every h/p candidate in every file has a following
   same-string note; every slide CANDIDATE IN THE CORPUS FILES has a
   different-fret target (the synthetic fixture's target-less slide
   rides the documented letter-only corner — review round nit);
   target; every brush candidate sits on a stack note. (The task's
   "contradict the owner" clause — e.g. a hammer-on candidate with no
   following same-string note at all — has no corpus instance; the
   owner spot-check measure is the reference instance.) Values
   OUTSIDE the confirmed set stay unattributed (extras bag): the owner
   confirmed the four gesture families, nothing else — tab-dooley's
   0x0f×272 (dead-note-candidate) + 0x04 + 0x0c×2 and the NKY/OON/
   TWIW/wildwoodflower high-bit populations (0x20/0x30/0xa0…) are
   writer-dialect metadata with no oracle (§23e posture:
   record-and-park). The old §12 projection read the FULL 0..15 byte;
   the amendment restores the gesture subset only.

**THE SPOT-CHECK MEASURE (the pin) — AB m37 (0-based), the last
measure of the "Banjo Solo" track, decoded note-by-note:**

Track 0 IS the "Banjo Solo" track (the track-block name); m37 is its
LAST measure — and the file's last (38 measures, m0..m37; the
"Ending" text section heads m34 per the §22c mapping, so m37 sits
inside the Ending — the owner's "last measure of the Banjo Solo" is
the track's final bar). The bytes (components #524–#531, file
offsets 258+524×6 onward):

    #524 pos128 t0s0 fret0 d4=0x01 d5=0x00 type=0x01  HAMMER-ON, top string
    #525 pos160 t0s0 fret2 d4=0x00 d5=0x00 type=0x03  h target (same string, +2)
    #526 pos128 t0s1 fret1 d4=0x00 d5=0x00 type=0x02  stack note 1
    #527 pos0   t0s2 fret0 d4=0x00 d5=0x02 type=0x21  (data[5] retired)
    #528 pos128 t0s2 fret0 d4=0x00 d5=0x00 type=0x01  stack note 2
    #529 pos32  t0s3 fret4 d4=0x03 d5=0x01 type=0x25  SLIDE carrier (fret 4)
    #530 pos64  t0s3 fret2 d4=0x00 d5=0x00 type=0x03  slide target (fret 2)
    #531 pos128 t0s3 fret0 d4=0x05 d5=0x01 type=0x21  BRUSH (stack member)

(file string s → model string: s0→3, s1→2, s2→1, s3→0, s4→4 drone —
the banjo course-order mapping, string-index.ts.) Reconciled with the
owner's words:

- "a slide from 4 to 2" = #529 (carrier, file string 3 = model string
  0, fret 4, data[4]=0x03) → #530 (the following same-string note,
  fret 2) ✓ — carrier fret 4, target fret 2, same string.
- "a brush across the strings" = #531 (data[4]=0x05) — a note of the
  slot-8 chord stack (#526/#528/#531 at onset 8, plus the hammer-on
  note #524 at the same onset — review round nit — the strum the P5.9
  disposition reads as the chord stack; the canvas notates the stack,
  no brush glyph exists — FR-12.6 pins no brush mark, clean-room)
  ✓ (SUPERSEDED by §23g — the brush mark now draws per the owner's
  oracle answer).
- "the top string also hammering-on with that brush stroke" = #524
  (data[4]=0x01) on file string 0 — the 1st string = the TOP tab line
  (model string 3 = D4, the display-top course string) — at the SAME
  onset (slot 8) as the brush stroke ✓; its target is #525 (same
  string, fret 2, slot 10 — a +2 interval, the fret+1 refutation
  made concrete).

The measure carries the data[4]=0x03 slide candidate AND the 0x05
brush AND the top-string 0x01 hammer-on — the bytes identify m37 as
the spot-check measure with no ambiguity (the file's only other slide
is m36's 2→4; the only other brush is nowhere — AB carries exactly
one brush).

**The one-effect-per-note edge — resolved by the bytes, recorded:**
the owner's gesture PAIR (brush + top-string hammer-on) decomposes
across TWO notes at the shared onset: the brush byte rides the stack
member (#531), the hammer-on byte rides the top-string note (#524).
No note carries both — data[4] is ONE byte (one gesture per note,
structurally), so the model's existing `Note.effect` field is
sufficient and NO gesture-pair field was added to core/model (the
task's "prefer existing fields" — the bytes never required one). The
limitation is recorded honestly: a v2 note can carry at most ONE
gesture (the byte's own capacity), and the serializer's effect-slot
reconstruction (§16a) keeps one effect per note — the model has never
been able to carry a gesture PAIR on a single note, before or after
this lane. Had the bytes placed both gestures on one note, the honest
record would have been the limitation (the byte cannot encode it),
not a model change.

**Per-file gesture census after restore** (the data[4]∈{1,2,3,5}
attributions; pinned in corpus-sweep's V2_GESTURE_CENSUS +
technique-roundtrip's V2_CARRY_FILES + the v2-golden AB pins):

| v2 file                                    | restored gestures                          |
| ------------------------------------------ | ------------------------------------------ |
| Ban-AngelineBaker-Bas                      | hammer-on 21, pull-off 4, slide 2, brush 1 |
| Ban-AmazingGrace                           | hammer-on 9, pull-off 2, slide 4, brush 13 |
| Ban-BattleHymnRepublic-Mel                 | brush 1                                    |
| Ban-LeaningEverlastingArmsBU               | hammer-on 5, pull-off 1, slide 9           |
| Are You Washed In The Blood Beginner Banjo | hammer-on 6, pull-off 3, slide 14          |
| Man-NoPowerInTheWater                      | hammer-on 2, pull-off 2, slide 9, brush 1  |
| The World Is Waiting                       | brush 1                                    |
| tab-dooley                                 | hammer-on 3, pull-off 12, slide 14         |
| wildwoodflower                             | hammer-on 6, pull-off 3, slide 11, brush 2 |
| synthetic/synthetic-techniques-v2          | slide 1                                    |
| Arkansas Traveler                          | ZERO (data[4] all zero)                    |
| Nobody Knows You / Out Of Nowhere          | ZERO (data[4] populations outside the set) |

The retired BEFORE census (V2_RETIRED_TECHNIQUE_CENSUS) stays as the
record; the corpus-sweep rot guard pins that the restored counts never
exceed the retired record's per-type counts (the restoration re-reads
the same bytes — it recovers a subset, never mints new attributions).
TWIW is the instructive row: retired "brush 2" — the second brush was
a data[5] effect3 nibble (stays zero); the restored brush is the
data[4]=0x05 note only. Man-NoPower's retired natural-harmonic ×23
was a data[5]-derived attribution — stays zero (its data[4] gesture
population is h2/p2/s9/b1).

**What stays zero (the §23 retirement that stands):** every
data[5]-derived attribution on every v2 file — let-ring, slap,
rasgueado, ghost-note, staccato, roll, palm-mute, choke,
natural-harmonic, artificial-harmonic, dead-note, bend, bend-release,
tap, vibrato, tremolo-bar, tremolo. The corpus-sweep pin: no v2 note
carries an effect outside {hammer-on, pull-off, slide, brush}.

**Serializer posture (v3-native re-encode):** the v2→v3 migration
re-encodes the gestures through the effect1 slot (codes 1/2/3/5 — all
four exist in the v3 vocabulary; h/p/slide are techniques with the
layout's joinTarget resolving the target at render time, brush rides
NATIVE per the strum disposition — the disposition governs notation
(the stack reads as the strum), not the byte). The unattributed
remainder (data[5], non-gesture data[4], type-bit-5) keeps the §16b
CARRY posture (hex-exact + warning); the carry counts dropped per
file (the gesture-only notes left the carry: AB 208→204, AmazingGrace
137→125, AYWB 88→65, tab-dooley 305→276, wildwoodflower 426→412,
Man-NoPower 61→60, BattleHymn 203→202, Leaning 224→222, TWIW
2804→2803, synthetic-v2 13→12; Arkansas/NKY/OON unchanged). The
import warning reworded: the data[5]/non-gesture population + the
attributed gesture count (never silent). Round-trip byte-stability
re-proven on AB + the affected corpus files (the RT suite: document
equality + idempotency after the first pass; the re-imported v3
stream carries the same gesture counts — technique-roundtrip's v2
block pins it per file).

**Pins (this round):** corpus-sweep (V2_GESTURE_CENSUS + the
gesture-only v2 sweep + the retired-record rot guard + the AB oracle
pin: 204 flags / 204 bit5 / zero data4 tokens + the PINS extras
counts); v2-golden (AB measure-1 hammer-on restored — the owner's
original reading NAMED it; the NEW m37 spot-check pin note-by-note;
Man-NoPower 61→60 — its data[4]-only note is the restored fret-3
brush); technique-roundtrip (the v2 carry block: gesture counts +
carry counts + the re-imported-v3 gesture preservation per file);
technique-fixtures (synthetic-v2: the data[4]=0x03 note attributes a
slide, 12 carry entries, the warning reworded); serializer-roundtrip
(tab-dooley carry 305→276); e2e-sync test 11 (AB canvas, SELECTED-track
scope — the canvas renders the selected track, Banjo Solo by default:
{hammer-on: 18, pull-off: 4, slide: 2} of the document's h21/p4/s2 —
the 3 Guitar-Rhythm hammer-ons at m9/m17/m25 sit outside the census,
the unit pins cover the whole document — + zero let-ring/slap/
ghost-note/rasgueado; brush has NO glyph — FR-12.6 pins no brush mark,
clean-room, the strum reads as the chord stack — recorded, not
drawn; SUPERSEDED by §23g — the brush mark IS drawn now, the census
carries brush: 1). The v3 pins are UNTOUCHED (p59-vocabulary-carry,
techniqueShowcase, techniques.test, menuItems — the app-side
glyph/menu surfaces stay; the v3 decode never moved).

**Goldens/ER-1 (regenerated, byte-diff verified gesture-slots-only):**
golden-tab-dooley-familyB + er1-family-b-tab-dooley: 29 differing
bytes = 3 effect1=1 + 12 effect1=2 + 14 effect1=3 (the restored
h/p/slide; nothing else moved — the file lengths are unchanged);
golden-synthetic-techniques-v2: 1 differing byte = effect1=3 (the
slide note). The ER-1 owner re-open check for er1-family-b-tab-dooley
remains OUTSTANDING (the artifact changed again since the 2026-12-21
pass — ER1-CHECKLIST.md updated).

**Residuals (recorded, not blocking):**

- **The cross-measure joins:** AB's 10 slot-14 hammer-ons (m6/m7/
  m14/m15/m18/m22/m23/m26/m30/m31 — the last note of the measure
  hammering-on to the next measure's first note on the same string) +
  AmazingGrace m0's cross-measure slide: the gesture attributes (the
  bytes support it — the target exists, same string, later onset),
  but the layout's glyph plan is per-measure (computeTechniqueGlyphs
  takes one measure's notes), so the join degrades to the documented
  letter-only marker (v1 corner). TablEdit's cross-barline link
  rendering is an owner question, not a decode one.
- **The out-of-set data[4] values stay unattributed** (tab-dooley
  0x0f×272 / 0x04 / 0x0c×2, the NKY/OON/TWIW/wildwoodflower high-bit
  populations — §23e posture: record-and-park; a future owner oracle
  — the lesson-pack authoring tool — could pin them).
- **The brush glyph:** ~~FR-12.6 pins no brush mark — the canvas
  notates the strum as the chord stack (P5.9 disposition) and the
  brush rides the model + the v3-native re-encode. Inventing a brush
  mark is out of bounds (clean-room); the owner question stands
  (§17 OQ-2 family).~~ **CLOSED by §23g — the owner's oracle answer
  ("drawing across the strings makes sense") pins the strum mark
  (FR-12.6.8); roll/choke/rasgueado stay unmarked (§17 OQ-2 still
  open for them).**
- **The gesture semantics are the decode's, the join rendering is the
  layout's:** the model carries the technique (Note.effect) and the
  layout resolves the join target (the nearest following same-string
  note, any interval — techniques.ts joinTarget). A future lane that
  wants cross-measure joins or a brush mark is a layout/FR-12.6
  question with an owner oracle, not a v2 decode question (the
  brush-mark half was answered by §23g; cross-measure joins remain
  open).

### 23g. Brush glyph amendment (owner oracle answer, brush lane 2026-12-27 — "drawing across the strings makes sense"): the FR-12.6 no-brush pin is SUPERSEDED — the strum/brush mark draws ACROSS THE STRINGS of the stack at the brush onset (FR-12.6.8)

**OWNER QUOTE (verbatim, the brush lane's answer to the open question
— §17c OQ-2's brush family; the owner is the TablEdit oracle and
specifies the convention at this level of detail — he is the oracle
for the rest):** "drawing across the strings makes sense" — i.e. a
brush/strum mark glyph IS wanted, drawn ACROSS THE STRINGS of the
chord stack at the brush onset (the TablEdit-familiar reading of the
owner's "a brush across the strings", §23f).

This SUPERSEDES the clean-room no-brush pin: FR-12.6.6's "roll,
brush, choke and rasgueado stay import-only and unmarked" loses brush
(roll/choke/rasgueado stay — OQ-2 still open for them), the §23f
residual "The brush glyph" bullet is CLOSED, and 05 grows FR-12.6.8
(the glyph spec, F12.6.8.1–5). The reference instance stays the
owner's own spot-check: AB m37 #531 — the slot-8 stack member
(#524/#526/#528/#531 at onset 8; model strings 3..0 → display lines
0..3; the banjo drone is NOT in the strum).

**The glyph convention (recorded decisions — the owner pinned the
reading; the rest is this lane's judgment, flagged for his
cross-check):**

- SHAPE (owner's SECOND ruling, verbatim: "the brush should be a
  straight arrow going straight up rather than the squiggly line"):
  a STRAIGHT vertical arrow pointing up (palette ink, ~1.2px stroke)
  — shaft through the stack's string range at the brush note's
  column; the axis sits 11px RIGHT of the digit column (clear of the
  fret digits' knockouts (a 1-digit label is ~13.5px wide) AND of
  the stack's stem (which rides the onset column)); an open V head
  at the TOP (tip topmost, wings hang below it so the y-extent stays
  the span); wider labels (2-digit/decorated frets) degrade into the
  behind z-order (the digit wins — recorded); the shaft's endpoints
  land ON the outermost stack strings' lines (no overshoot into the
  technique band / stem-beam zone — the span IS the stack's string
  range). The first ruling's wave shape ("drawing across the
  strings") fixed the POSITION, not the shape — superseded.
- DIRECTION: UP — the arrow head points straight up (the shaft runs
  bottom→top); supersedes the first ruling's "no direction".
- SPAN RULE: brush inside a chord stack (non-rest notes sharing its
  onset slot — the layout's stack identity in BOTH the chordMember-run
  and onset models) → the mark spans the STACK's strings (topmost to
  bottommost member); brush on a SINGLE note → the mark spans ALL
  strings of the track (a brush stroke crosses the neck — drone
  included). The single-note span is the EXTENSION beyond the owner's
  stack instance — FLAGGED for the owner's cross-check.
- MULTIPLE BRUSHES: one mark per onset — distinct onsets are never
  merged (each stroke states itself); two brush members sharing one
  onset collapse to one mark (the first carries it — identical
  overlapping arrows would be two inks on one stroke). Recorded.
- LAYERING: the mark paints BEHIND the note glyphs — the digits'
  opaque knockouts win the z-order, so no fret number is ever
  obscured (the mark reads as passing behind the chord). Recorded
  (the brief's "must not obscure digits" constraint).
- ENTRY + PLAYBACK: entry stays import-only (the menu is scoped to
  the FR-4.x vocabulary; the glyph renders the decoded byte — the
  menuItems comment was updated for truth). PLAYBACK is UNCHANGED by
  this lane — the stack still strikes simultaneously; the audible
  companion (a strum-roll of small per-string attack offsets) is a
  recorded FOLLOW-UP CANDIDATE, NOT built — the owner has not asked
  for it.

**The plan surface:** core/layout/techniques.ts grows BrushGlyph (the
plan carries the column x + the span endpoints ONLY — shape lives in
paths — plus the span rule + per-onset dedupe); core/layout/paths.ts
grows brushArrowPath (straight shaft bottom→top on the axis + open V
head at the top, head size exported as BRUSH_ARROW_HEAD_* constants —
the shaft's endpoints ARE the span it covers). computeTechniqueGlyphs
takes the staff bottom line (the single-note rule needs it). SystemView
splits the measure's glyph plan by paint order: BrushMarkLayer paints
FIRST (behind stems/digits/ties), TechniqueLayer keeps the P3.2 order.

**Pins (this lane):**

- unit (techniques.test.ts): stack brush spans the stack strings;
  single-note brush spans all track strings; two onsets → two marks
  (no merging); two members on one onset → one mark; a rest sharing
  the onset never extends the span; a brush on an open string still
  marks (the AB instance is fret 0); the AB m37 slot-8 shape case
  (span = the stack's four strings, the drone excluded).
  paths.test.ts (brushArrowPath): shaft straight on the axis with the
  tip topmost / head V exact string at the recorded size / every
  vertex on the axis or the wings (no squiggle) / degenerate span →
  shaft alone.
- unit (brushGlyphV3.test.ts): the v3 CORPUS brushes — are_you_washed
  (the owner's fixture, t4 m64) + WhenTheRoll (t3 m38) — decode →
  layout → plan: the mark spans the stack's strings on the v3 decode
  path (EFFECT1_MODEL_MAP[5]). The v3 SYNTHETIC fixture carries NO
  brush (the builder's effect1 vocabulary has no code 5 — tools/ is
  not this lane's; the fixture stays as generated) — the synthetic
  pin is SKIPPED HONESTLY (the corpus fixtures carry the v3 proof).
- e2e-sync test 11 (AB, the import chain): the technique census is
  {brush: 1, hammer-on: 18, pull-off: 4, slide: 2} (+1 brush at m37 —
  AB carries exactly one, on track 0); the m37 geometry pin — the
  brush glyph's y-range spans the stack's four strings (getBBox vs
  the stack notes' label y attributes, SVG user units — zoom-
  independent) and stops before the drone line; PRINT PARITY — the
  print DOM carries the one brush glyph (PrintScore renders the same
  SystemView — structural, the repeats-spec precedent).
- Golden: the layout goldens do NOT carry technique glyph plans
  (computeTechniqueGlyphs is the renderer's input, not
  layoutTrack's output) — the AB m37 case is unit-only, recorded
  honestly (the techniques.test golden snapshot measure carries no
  brush; its snapshot is unchanged).

## 24. Insert-rest dense-song owner-report lane — the "always disabled" rest row; the covered-cell census on the owner's playing surface; the truncation fix (editor-side — NO TEF-format pin moves)

**OWNER REPORT.** "The 'insert rest' option in the context menu
appears to do nothing (it's always disabled)."

**VERIFIED ROOT CAUSE — the census (probe evidence, kept in the
report).** On a dense song EVERY clickable cell sits inside some
note's span, so the 68cd361 refusal gate (disabled = coveringIndex
!== null, title "The cell sits inside a note — rests cannot split
one") made the row dead EVERYWHERE except empty measures. The cell
census of Ban-AngelineBaker-Bas.tef track 0 (the owner's actual
playing surface — 38 measures, 5 tab lines) through
resolveCanvasTarget yields:

| census bucket           |    cells |
| ----------------------- | -------: |
| glyph (kind 'note')     |        0 |
| cellFree (no covering)  |        0 |
| cellCovered             |     2945 |
| other                   |       95 |
| **total (38 × 16 × 5)** | **3040** |

The load-bearing number is **cellFree = 0**: a dense tab leaves no
bare cell, so the coverage gate disabled the row on effectively the
whole surface. (The gate was not misfiring; the semantics were too
narrow for real songs. The owner's 2945/95 split is their probe's
sampling; an independent reproduction confirms cellFree = 0 and the
3040-cell total — 2945 + 95 = 3040.)

**THE FIX (editor-side; specs/05 FR-4.5 + 03 + 06 §P5.9 carry the
amendment).** Insert-rest at a COVERED cell now TRUNCATES the covering
note RUN (all chord members sharing its onset) at the clicked onset —
an explicit duration edit under the in-place duration contract — then
inserts the rest at the clicked onset occupying the freed span [k,
next onset or measure end) via the restsForWidth decomposition. A
non-representable truncation width clamps to the largest representable
<= it and leaves the residue a BARE hole (owner rule: holes render
bare, never auto-rests); the rest still starts AT the clicked cell.
Truncate + rest insert are ONE undoable command; undo restores the
covering note's duration byte-exact. The old "rests cannot split one"
title is SUPERSEDED — a rest now DOES split a note, by truncation.
The gate (restInsertBlockFor) and the store action read ONE planner
(planRestInsertion), so neither enables what the other refuses.

**TEF-FORMAT POSTURE — nothing moves.** This lane is editor entry UX;
it touches no decode, encode, or model pin. Rests remain the v3 native
rest component (type 0x33, decoded to `fret: -1`, re-emitted by the
serializer — §15f/§16); the v2 vocabulary still has no rest construct.
A truncation residue is a plain onset gap (bare staff), which the
position-free model and the serializer already carry — no new TEF
construct, no golden change. The census is recorded here only because
the evidence comes from the owner's TEF song (Ban-AngelineBaker-Bas,
the §18f/§23 fixture); the editor behavior it pins lives in 05 FR-4.5.
