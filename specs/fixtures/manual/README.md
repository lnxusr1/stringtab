# Manual validation songs (P1.12)

Two real, full-length tabs used as regression assets for the Phase 1
exit criterion _"P1.12 manual song authored and committed; opens
cleanly in the app after a fresh install (PWA cache wiped)"_ (06).
They are **fixtures, not product data** — nothing in `src/` ships
them; the only app-side consumer is the DEV-only
`#validation-songs` route (see below).

Both files are app-document JSON in the 03 `TabDocument` shape (the
same shape the P1 seed song carries): `{ id, title, document }`.

## The songs

| File                      | Song                              | Source                                                                                                                 | Instrument              | Tempo   | Measures | Duration |
| ------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------- | ------- | -------- | -------- |
| `ode-to-joy-guitar.json`  | Ode to Joy (Solo Guitar)          | "Freude, schöner Götterfunken" — L. van Beethoven, melody from the final movement of the Ninth Symphony, public domain | Guitar, Standard E      | 112 BPM | 64 (4/4) | ~2:17    |
| `mary-lamb-mandolin.json` | Mary Had a Little Lamb (Mandolin) | Traditional melody, lyrics by Sarah Josepha Hale (1830), melody public domain                                          | Mandolin, Standard GDAE | 104 BPM | 60 (4/4) | ~2:18    |

### Arrangement notes (read before judging fidelity)

These are faithful **melodic** statements of the public-domain
material, arranged for the P1 single-track tab editor. Honest
disclosures about the arrangement choices:

- **Ode to Joy** — the 8-bar period is stated 8 times (the tune is
  period-strict; this matches how the chorus is sung across the
  Schiller stanzas). Measures 17–32 are the period transposed up a
  fourth (C → F, key signatures recorded in the document); the rest
  is in C. Phrase endings alternate open (…E h D q D q) and closed
  (…E h D q C q); the rhythm follows the common simple 4/4 hymnal
  arrangement (quarter-note melody, held phrase endings).
- **Mary Had a Little Lamb** — the 4-bar period is stated 14 times
  with a final group resolving to the tonic (E q G q **C** h).
  Measures 17–28 are transposed up a fourth (C → F). The C sections
  sit on the mandolin's G and D courses (the beginner position);
  the transposed F sections move up to the D and A courses (open A
  course + 3rd fret). All frets 0–5.
- Both documents exercise real model features beyond the seed song:
  multi-event `keySignatures`, long measure runs (line breaking /
  system gutters), and course-grouped rendering (mandolin).

### Deterministic authoring

The JSON files are generated — never hand-edited:

```bash
node tools/fixtures/author-manual-songs.mjs
```

The script re-derives both files from its embedded pitch/rhythm data
(fixed key order, no timestamps, no randomness) and **refuses to
write** any measure that does not sum to exactly a full 4/4 grid —
the authoring-time equivalent of the layout engine's overfull guard.
Re-running it must produce byte-identical output.

## How to load them

### 1. In the app — DEV route (manual walkthrough / owner check)

```bash
npm run dev
```

Open `http://localhost:5173/#validation-songs`, pick a song, click
**Load**. The view hydrates the editor store with the fixture
(chunk-2 precedent: DEV-only hash route, dynamic import, lazy chunk —
unreachable in production builds). Clicking any hash-less URL
returns to the editor with the song loaded.

Caveat: loading via the dev route makes the fixture the working
song, so autosave will persist it under the fixture's id like any
other edit. That is by design (it exercises the real persistence
path); a fresh browser profile restores the normal seed.

### 2. Automated — e2e load check (prod preview)

`tests/e2e/validation-songs.spec.ts` injects each fixture into the
app's IndexedDB cache (simulating a previous session that saved it),
reloads in a **fresh browser context** (the "PWA cache wiped"
scenario), and asserts: title, tempo, measure count, rendered note
count (cross-checked against the fixture JSON itself) and zero
console errors — i.e. the real hydration path (shape check +
`validateDocument` + layout/render) accepts both songs.

```bash
npm run build && npm run preview   # or just: npx playwright test validation-songs
```

### 3. Integrity — unit test

`src/core/model/manualValidationFixtures.test.ts` validates both
committed files against the core model: `validateDocument` returns
zero issues, every measure fills its grid, the instrument/tuning
match the registry presets, and each song lands in the 2–3 minute
band at its stated tempo.

## Gotchas

- The fixtures live under `specs/` deliberately (regression assets
  belong with the other fixture corpora) — the dev route imports
  them across the directory boundary, which is why `tsconfig.json`
  carries `resolveJsonModule`.
- If you change the authoring script, re-run it and commit the
  regenerated JSON in the SAME change — the e2e and the unit test
  both read the committed files, not the script's output.
