# ER-1 manual checklist — TablEdit open check (P2.7 phase gate)

**Who runs this:** the OWNER (TablEdit v3.05 a1 — the primary oracle,
04 RT-3). The agent cannot run TablEdit; this checklist + the artifact
inventory below are the P2.7 gate deliverable for it.

**What ER-1 requires (04):** exported `.tef` output MUST open in
TablEdit **without repair prompts**. Manual checklist per release;
secondary readers (tunefox/TuxGuitar) are DEFERRED by the owner
(04 §Secondary formats; notes §7 P0.2g).

## Artifacts (regenerate with the golden suite)

All files under `specs/fixtures/tef-samples/serializer/er1/`, produced
by `TEF_REGENERATE=1 npx vitest run
src/core/tef/serializer-golden.test.ts` (committed bytes; the golden
suite pins them):

| File                                 | Origin                             | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------ | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `er1-family-a-WhenTheRoll.tef`       | Family A corpus (`tbed` magic)     | 4 tracks, 39 measures, text events, reading list, drum-change/ending/line-break components. **REGENERATED at the are_you_washed import fix — the export now PRESERVES the source's overlapping wire positions via onsets instead of clamping them (see the 2026-12-23 update below)**                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `er1-family-a-debt-ThereIsPower.tef` | Family A `debt`-magic corpus file  | Exports as `tbed` (the §6 pin); debt-writer preamble residual bytes preserved; 215 unknown-type (0x3e) components re-emitted verbatim. **REGENERATED at P3.3 AND at the are_you_washed import fix — owner re-open required (see the updates below)**                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `er1-family-b-tab-dooley.tef`        | Family B corpus (TEF v2)           | v2→v3 migration: texts migrated to the text-events section, repeats/scale-syncopation/unknown components carried out of the file (report), 4 tracks. **REGENERATED at the are_you_washed import fix (onset-preserving export; see the 2026-12-23 update below), at the §23 effect-slot retirement (2026-12-26: the export stopped emitting the 305 effect-slot bytes the v2 projection minted from data[4]/data[5]), AND at the §23f amendment (2026-12-26 owner cross-check answer: the data[4] GESTURE byte is restored — 29 effect1 slot bytes came back (3 hammer-on + 12 pull-off + 14 slide, byte-diff verified gesture-slots-only); the data[5] side stays retired) — owner re-open required (see the updates below)** |
| `er1-new-song.tef`                   | Fresh in-app song (`buildNewSong`) | ER-3 clean export: canonical structures only, no extras                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

## Steps (owner)

For EACH artifact:

1. Open the file in TablEdit v3.05 a1.
2. **No repair prompts / no error dialogs** — this is the ER-1 bar.
   (If one appears: screenshot + the exact prompt text; record it in
   tef-format-notes.md §16 residuals — ER-1 wins over ER-2 conflicts
   per 04, and the fix lands before the phase gate closes.)
3. Spot-check the score renders:
   - `er1-family-a-WhenTheRoll`: 39 measures, 4 tracks (Banjo /
     Mandolin Solo / Guitar Solo / Rhythm Guitar), tempo 120; note
     that 287 notes were clamped to measure ends on export (source
     overlaps; the position-free model cannot carry them — order is
     preserved, exact overlap positions are not).
   - `er1-family-a-debt-ThereIsPower`: 33 measures, tempo 200 (the odd
     beginner-hymn tempo, notes §12/§13 — faithful, not a bug), "Banjo
     Open G" tuning; the 0x3e component population re-emitted verbatim
     (TablEdit rendered them when it opened the debt ORIGINAL — check
     it still does).
   - `er1-family-b-tab-dooley`: 38 measures, 4 tracks, the migrated
     section-marker texts ("verse:" etc.) present as text events
     (unreferenced — v2 text carries no position); capo/key prose in
     the comments field (v2 had no key field — prose only).
     **§23/§23f updates (2026-12-26): the export carries the RESTORED
     data[4] GESTURE techniques (hammer-on/pull-off/slide — effect1
     slots 1/2/3, 29 bytes; the owner's cross-check answer confirms
     those families in the v2 sources) and NO data[5]-derived marks
     (let-ring/slap/rasgueado — the retirement stands: the owner's
     TablEdit shows no ghost notes/let rings/slap). Spot-check: the
     score renders clean (notes + the gesture marks the owner named
     in the AB cross-check answer) AND opens without repair prompts.**
   - `er1-new-song`: 4 empty 4/4 measures, tempo 120, one standard-E
     guitar track named "Guitar (Standard E)".
4. Record the result (pass/fail per file + any prompt text) in
   tef-format-notes.md §16 at the phase gate.

## Known risks this check covers (writer residuals, notes §16)

- Non-4/4 exports were NOT part of this inventory (all four artifacts
  are 4/4) — the header constants @202-205 are unattributed; a non-4/4
  export is untested against TablEdit.
- The canonical minimal print metadata (empty footer) appears in
  `er1-new-song.tef` and `er1-family-b-tab-dooley.tef` — TablEdit
  acceptance of an empty footer is untested (corpus files always carry
  the 224-byte footer).
- The debt export mixes a `tbed` magic with debt-writer preamble
  residual bytes (byte 0 ∈ {8, 16}, byte 4 ∈ {b1, a3}) — untested
  combination; IR-1 preservation chose the residual bytes.
- Track-name fallback normalization: source-empty names export as
  "Track 1"/"Track 2" (the import fallback) — not present in these
  four artifacts, but any corpus export with empty names has it.

## Result (phase gate, 2026-12-21) — PASSED

The owner opened ALL FOUR artifacts (er1-family-a-WhenTheRoll.tef,
er1-family-a-debt-ThereIsPower.tef, er1-family-b-tab-dooley.tef,
er1-new-song.tef) in TablEdit v3.05 a1 — all opened WITHOUT repair
prompts, on 2026-12-21. No prompt text to record in the §16
residuals. ER-1/RT-3 satisfied with owner evidence; the verbatim
record lives in the 06 Phase 2 retrospective (the phase record) and
the result line in `specs/tef-format-notes.md` §16f.

**OPEN (2026-12-26, §23 effect-slot retirement + §23f amendment):
`er1-family-b-tab-dooley.tef` was REGENERATED TWICE — first at the §23
retirement (the 305 effect-slot bytes the v2 projection minted from
data[4]/data[5] stopped being emitted), then at the §23f amendment
(the owner's cross-check answer restored the data[4] GESTURE byte: 29
effect1 slot bytes came back — 3 hammer-on + 12 pull-off + 14 slide,
byte-diff verified gesture-slots-only, nothing else moved). The owner
re-open check for THIS artifact is outstanding (the other three
artifacts are unchanged since the 2026-12-21 pass).

## P3.3 update (2026-12-21) — one artifact's evidence is STALE

`er1-family-a-debt-ThereIsPower.tef` was REGENERATED during the P3.3
chords round: the serializer's §18c chord-component regeneration
re-anchors the 0x35 records to the event track's first string and
re-emits them in document order (the P2.7 writer had spliced the
source components verbatim). 665 bytes differ from the bytes the
owner opened at the P2.7 gate (the file is still 7140 bytes; the §6
tbed pin is intact), and its byte-identical golden twin
`golden-ThereIsPower-debt.tef` changed the same way. The other three
artifacts are byte-identical to Phase-2 — the "Result" section above
stands for them unchanged.

For `er1-family-a-debt-ThereIsPower.tef`:
**regenerated at P3.3 — Phase-2 owner evidence stale for this
artifact — owner re-open required at P3 gate.** The owner re-runs
steps 1–3 for THIS file only (spot-check: 33 measures, tempo 200,
"Banjo Open G" tuning, the 0x3e population still rendered) and
records the result in tef-format-notes §18 residuals at the P3 gate.
See tef-format-notes.md §18e (ER-1 bullet) for the full record.

## 2026-12-23 update (are_you_washed import fix) — three artifacts REGENERATED

The import fix (tef-format-notes §20) keeps the decoded wire positions
as absolute onsets, and the serializer places notes at their onsets
instead of re-deriving positions from durations. Exports of
GAPPED/OVERLAPPED sources therefore no longer cram notes
sequentially (§16e): they carry the source's own wire positions —
TablEdit's own polyphonic representation. DURATION-CONSISTENT sources
are unaffected (golden-gt-guitar / golden-new-song byte-identical).

REGENERATED (component-record LOCATION fields changed; document
content unchanged — RT-1 pins document equality, extras equivalence
and byte idempotency for every affected corpus file):

- `er1-family-a-WhenTheRoll.tef` — the 287 overlap-clamped notes are
  no longer clamped: the export preserves the source's overlapping
  positions (onset model). Spot-check update: 39 measures, 4 tracks,
  tempo 120, and the score shows the source's overlaps at their wire
  positions (NOT crammed to measure ends).
- `er1-family-a-debt-ThereIsPower.tef` — regenerated AGAIN (on top of
  the P3.3 regeneration): position fields only.
- `er1-family-b-tab-dooley.tef` — v2 native positions → v3 onset
  positions (the migration's position mapping).

`er1-new-song.tef` is byte-identical (a fresh in-app song carries no
onsets — the legacy cumulative path is unchanged).

**Owner re-open required for the three regenerated artifacts at the
next gate** (steps 1–3; Phase-2 evidence stands for
`er1-new-song.tef`). The golden twins
(`golden-WhenTheRoll.tef`, `golden-ThereIsPower-debt.tef`,
`golden-tab-dooley-familyB.tef`, plus `golden-mountain_music.tef` and
`golden-synthetic-techniques-v2.tef`, which are not ER-1 inventory)
changed the same way — the golden suite re-imports them clean.

**Comments/copyright lane update (owner request: "and I think there
should be comments and perhaps copyright as well."):** the Family B
info-block FIELD-MAPPING RULING (04 §header mapping — the owner's
reference fixture Ban-AngelineBaker-Bas.tef carries the performance
prose in info-block field 2 and the artist in field 3) swapped the
author/comments labels the v2 parser assigns — and with them the
metadata strings every Family B export writes. Regenerated (the diff
IS the review — verified author/comments-swaps-only, byte-lengths
identical):

- `er1-family-b-tab-dooley.tef` — REGENERATED (third time; on top of
  the §23/§23f regenerations above).
- `golden-tab-dooley-familyB.tef` + `golden-synthetic-techniques-v2.tef`
  — the golden twins changed the same way (the golden suite
  re-imports them clean; ER-2 determinism holds — same input, same
  bytes).

**Owner re-open required for `er1-family-b-tab-dooley.tef`** (steps
1–3 — it joins the outstanding re-open list above; the other three
artifacts are unchanged since their last recorded pass).
