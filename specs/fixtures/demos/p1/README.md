# P1 recorded-walkthrough captures

Phase 1 exit-criterion-1 evidence (06): _"Every P1-level FR in 05 F3.1–
3.4, F8.1–8.2 and the P1-tagged F12 items … demoable in a recorded
walkthrough (script + screen capture committed under
`specs/fixtures/demos/p1/`)."_

The script is `tools/demos/p1-walkthrough.mjs` (`npm run demo:p1`); the
PNGs next to this file are its output. Every capture runs against the
**prod preview build** (`vite preview` serving `dist/` — the same
server the e2e suite uses; the script builds `dist/` first if it is
missing and reuses an already-running preview on port 4173).

## Re-running

```bash
npm run build && npm run demo:p1   # explicit fresh-build sequence
# or simply (builds only if dist/ is missing):
npm run demo:p1
```

Deterministic by construction: fixed fixture data, fixed 1440×900
viewport, no timing-dependent pixels — a rerun overwrites every PNG
with equivalent content. The script fails loudly (non-zero exit) if any
assertion in a capture section breaks, so it doubles as a smoke check
of the demo paths.

## Capture inventory

| File                                       | Shows                                                                                                                             | Evidences                                                              |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `p1-01-shell-five-zones.png`               | The editor as the main view: header / toolbar / sidebar / canvas / statusbar                                                      | FR-12.1.1 (five zones)                                                 |
| `p1-02-header-action-slots.png`            | Header action slots — Print / Share / Download .tef / Install app / Account — disabled with phase tooltips, no faked function     | FR-12.1.2                                                              |
| `p1-03-statusbar-scaffold.png`             | Status scaffold: transport slots disabled until P4, tempo + zoom steppers, sync-dot slot (P2.10)                                  | FR-12.2.1                                                              |
| `p1-04-sidebar-sections-expanded.png`      | Sidebar sections with the Chord library expanded (it starts collapsed)                                                            | FR-12.3.1                                                              |
| `p1-05-sidebar-collapsed.png`              | Sidebar collapsed via the toolbar toggle                                                                                          | FR-12.3.1                                                              |
| `p1-06-registry-guitar-selected-track.png` | Selected-track panel: registry preset visible (instrument, tuning strings, capo, courses)                                         | FR-12.3.2, FR-8.1.2 (registry)                                         |
| `p1-07-registry-banjo-drone.png`           | Banjo Open G: drone on the BOTTOM line outside course grouping, 2 course brackets over the long strings                           | FR-8.2.1/8.2.2 (06 exit: screenshot evidence)                          |
| `p1-08-registry-mandolin-courses.png`      | Mandolin octave GDAE: 4 course brackets over NON-monotonic course-ordered storage (P1 review item 1)                              | FR-8.2.1 (06 exit: screenshot evidence)                                |
| `p1-09-durations-showcase.png`             | Durations track: whole…16th, dotted values, an in-measure tie arc, triplet "3" markers, rests (one measure per class — see below) | 06 exit "Durations: whole…16th, dots, ties render" (FR-3.4.x, FR-12.5) |
| `p1-10-create-song-notes.png`              | New Song → two click-placed notes in the first empty measure                                                                      | P1.11 / FR-3.1.1, FR-3.2.1                                             |
| `p1-11-create-song-after-reload.png`       | Same song after a full reload: notes intact, undo stack empty (UR-3)                                                              | P1.11 "create → enter notes → reload → intact", SR-3, UR-3             |
| `p1-12-context-menu-note-scope.png`        | Note-scope context menu with scope-labeled rows (cut/copy/paste/delete + Del shortcut)                                            | FR-12.8.2, FR-3.2.1                                                    |
| `p1-13-context-menu-duration-submenu.png`  | Duration submenu drilled in: base values whole…16th + dot/triplet toggles                                                         | FR-3.2.2, FR-12.8.2                                                    |
| `p1-14-undo-redo.png`                      | Post-delete state with the toolbar undo enabled (undo then asserted to restore the note; redo re-enables)                         | UR-1 (undo/redo), FR-3.3.x                                             |
| `p1-15-persistence-reopen.png`             | Kill-variant (a): tempo edit committed to IndexedDB, tab killed, reopened — 130 BPM survives                                      | 06 exit persistence bullet, SR-3/FR-12.2.2                             |
| `p1-16-validation-ode-to-joy.png`          | Ode to Joy (guitar, 64 measures) hydrated through the real boot path in a fresh profile                                           | P1.12 / 06 exit "opens cleanly after a fresh install"                  |
| `p1-17-validation-mary-lamb.png`           | Mary Had a Little Lamb (mandolin, 60 measures, course-grouped) — same path                                                        | P1.12 / 06 exit (fresh install)                                        |

## The showcase fixture

`showcase-document.json` (same directory) is the purpose-built demo
document the registry + durations captures inject through the REAL
hydration path (IndexedDB record + `currentSongId` pointer → reload →
`validateDocument` → layout/render). Three tracks:

- **Guitar (Standard E)** — the durations showcase, one measure per
  class: whole / half+half / quarters / eighths / sixteenths / dotted
  quarters / tie pair + half + quarter / triplet run + eighths +
  quarter / dotted half + dotted eighth + sixteenth / rest + quarter +
  half. Every measure sums to exactly a full 4/4 grid (the layout
  engine's overfull guard is the canary — a mis-summed measure throws
  at render time).
- **Banjo (Open G)** — drone (internal index 4, pinned in
  `specs/tef-format-notes.md` §8) on the bottom line, 2 courses over
  the long strings (FR-8.2.2 exclusion).
- **Mandolin (Octave GDAE)** — 4 courses over the non-monotonic
  course-ordered tuning `[55, 67, 62, 74, 69, 81, 76, 88]` — the
  visual companion to the 03 tuning-invariant amendment.

Tunings mirror the registry presets (`src/core/instruments/`) exactly;
the script cross-checks rendered note-glyph counts against the
fixture per track (rests render as `g.rest`, not `g.note`).

## What the captures do NOT cover (and where it lives)

- **Persistence variants (b) and (c)** — the graceful-close kill
  (after the `visibilitychange` flush hook) and the fresh-install
  fallback are asserted, not captured:
  `tests/e2e/persistence.spec.ts` — `(b) graceful close: kill right
after the visibilitychange flush` and `(c) fresh install (empty IDB)
falls back to the seed song`. Variant (a) is captured above AND
  asserted by `(a) edit + debounce elapse + hard tab kill survives
reopen`. The manual protocol write-up: `docs/persistence-manual-test.md`.
- **Validation-song load checks** — the `#validation-songs` route is
  DEV-only by design (chunk-2 precedent: fixtures never land in the
  prod bundle), so the captures inject the committed
  `specs/fixtures/manual/*.json` through IndexedDB exactly like
  `tests/e2e/validation-songs.spec.ts` does
  (`loads ode-to-joy-guitar.json …` / `loads mary-lamb-mandolin.json …`).
- **UR-1..3 unit pins** — stack cap / coalescing window / per-song
  isolation are named unit tests in `src/core/edit/history.test.ts`
  (plus `editorStore.test.ts` hydrateSong isolation), per the 06 exit
  wording "verified by named unit tests".
- **Duration round-trips** — `src/core/model/duration.test.ts` pins
  every duration class through the TEF enum round-trip; the captures
  show the RENDER side only.

## Gotchas

- The script needs the prod build (`dist/`). Running it against a
  stale `dist/` captures a stale app — rebuild first if `src/` moved.
- If a previous run left a preview server on 4173, the script reuses
  it (playwright.config.ts `reuseExistingServer` posture); kill it to
  force a fresh serve.
- The script spawns `npm run preview` detached and kills the whole
  process group on exit — a plain SIGTERM to the npm wrapper would
  orphan vite holding the port.
