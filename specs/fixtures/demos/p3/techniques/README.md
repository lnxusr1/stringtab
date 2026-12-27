# P3.2 technique showcase — capture record

Phase-record captures for the 06 Phase 3 exit criterion P3.2 ("every
FR-4.x technique renders correctly and survives an import→export→import
cycle on technique-bearing samples"). The RENDERING half is what these
captures prove; the TEF half is proven by
`src/core/tef/technique-roundtrip.test.ts` + the corpus/fixture pins in
`src/core/tef/corpus-sweep.test.ts`.

Regenerate (deterministic: fixed fixture data, fixed 1440×900 viewport,
prod preview build):

```sh
npm run build && npm run demo:p3
```

The script (`tools/demos/p3-techniques.mjs`) injects
`showcase-document.json` through the REAL hydration path (IndexedDB
working-song record — the P1 walkthrough precedent) and asserts the
glyph counts as it captures (the assertions ARE the FR-12.6 vocabulary
evidence; a render regression fails the capture run, not just the
pixels).

## Fixture

`showcase-document.json` — one guitar track (Standard E), four 4/4
measures, one FR-4.x glyph family per measure. The TS builder
(`src/app/render/techniqueShowcase.ts`, used by the `#render-demo` dev
route + golden tests) and this JSON are pinned deep-equal by
`techniqueShowcase.test.ts` (drift protection).

| Measure | Family                                  | Notes                                                                                                    |
| ------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| m1      | hammer-on + pull-off                    | each link joins the PREVIOUS note (origin → target)                                                      |
| m2      | slides                                  | cross-string diagonal + same-string horizontal                                                           |
| m3      | bends + release                         | bend 1/2, bend-release 1/4, bend 1, then a PLAIN note (a bend glyph never carries a return path, FR-4.1) |
| m4      | vibrato / harmonic / P.M. / tremolo bar | fret-label decorations + band markers                                                                    |

Artificial harmonic shares the natural harmonic's `<n>` glyph (FR-12.6.4
names both; the model distinguishes them — unit tests cover both).

## Captures

| File                                   | Shows                                                     | FR / criterion mapping                    |
| -------------------------------------- | --------------------------------------------------------- | ----------------------------------------- |
| `p3-01-technique-showcase-full.png`    | the full showcase at default zoom (100%)                  | FR-4.1/4.2/4.3 render, FR-12.6.1–4 glyphs |
| `p3-02-technique-showcase-zoom-2x.png` | the same document at 2× (scale transform, no re-layout)   | FR-3.4.3 zoom without reflow              |
| `p3-03-technique-menu-vocabulary.png`  | right-click → Technique ▸: the FR-4.x vocabulary submenu  | FR-3.2.x entry, FR-12.8.2 rows            |
| `p3-04-technique-menu-magnitudes.png`  | Technique ▸ → Bend ▸: the §11 magnitude vocabulary + Back | FR-4.1 magnitudes, notes §11              |
| `p3-05-technique-applied-via-menu.png` | a Bend 3/4 applied through the menu, glyph on canvas      | menu → model → render chain end-to-end    |

## Glyph placement notes (the design, in one place)

- The layout reserves a 20px technique band between the ruler strip and
  the staff top (`TECHNIQUE_ZONE_TOP_PX`); band glyphs (bend/release
  arrows, P.M., tremolo bar, top-line link letters) live inside it —
  no collision with ruler ticks or measure numbers.
- Beams/stems own the space BELOW the staff (FR-12.5.1) — untouched.
- Bend strokes rise from the note's string line through the lines above
  (TablEdit-style: the bend belongs to that string's column); the
  release is a compact down-arrow event glyph (§11: "a down-pointing
  arrow plus the fraction").
- h/p/s join the measure's PREVIOUS note (the TEF effect rides the
  target note); no joinable predecessor degrades to a letter-only
  marker.
