# P1.9 — Performance measurement + renderer/worker decisions

Status: **final** (P1.9 work item, chunk 4 of phase/1-mvp-editor).
Gate document per 02 NFR-2 / 02 Q2 / 02 Q3 and 06 Phase 1 exit
criteria ("Performance: NFR-2 met on the 200-measure stress doc;
measurement recorded in the phase retrospective; renderer decision
documented").

## NFR-2 verdict: **PASS**

> NFR-2 (02): keystroke-to-render < 50 ms for documents of up to 200
> measures (inclusive — the P1.9 stress document is exactly 200
> measures).

| Metric                                            | Value                   |
| ------------------------------------------------- | ----------------------- |
| Counted iterations                                | 40 (5 warmup discarded) |
| p50 keystroke-to-render                           | **16.6 ms**             |
| p95                                               | 16.8 ms                 |
| max                                               | **17.0 ms**             |
| mean                                              | 16.7 ms                 |
| NFR-2 bound                                       | 50 ms                   |
| Verdict (strict: every counted iteration < bound) | **PASS**                |

Phase split (iteration means): layout **0.14 ms**, DOM patch/render
**6.88 ms**, frame-boundary wait **9.62 ms**. The actual synchronous
work is ~7.0 ms; the remainder is waiting for the next frame boundary
(rAF cadence — see methodology). A repeat run landed within ±0.2 ms of
these numbers (max 17.2 vs 17.0), so the result is stable.

**Consequence for the cheap path:** docs/renderer-starting-point.md
lists per-system virtualization as the mitigation if plain SVG misses
NFR-2. It does not miss — with ~3× headroom at 200 measures — so
virtualization is NOT implemented. It remains the documented fallback
if future documents (P2 TEF imports, denser notation) push past the
bound.

## Measurement methodology

- **Document:** `src/app/render/stressDocument.ts` — exactly 200
  measures, one guitar track, 4/4 @ 120 BPM, four quarter notes per
  measure (~800 notes), deterministic fixture (no randomness).
- **Harness:** `src/app/views/StressTestView.tsx` (`#stress-test`
  route; enabled in dev and `vite build --mode stress`, statically
  false in prod builds — chunk-2 precedent, main bundle verified
  clean by grep).
- **One iteration** = one simulated keystroke: one note's fret bumped
  (round-robin across measures/notes) producing a new immutable
  Track + TabDocument (the shape `SetNoteFretCommand` produces), then
  the app's real render path: `layoutTrack()` (the EditorCanvas memo)
  - preact `render()` of `TabScore` into an isolated container (same
    diff-patch mechanics as `useSyncExternalStore` re-renders).
- **Clock — what is ACTUALLY measured:** stops at the FIRST
  `requestAnimationFrame` callback after the render. That is
  keystroke (edit + layoutTrack + preact DOM patch) → **the next frame
  boundary**. rAF callbacks run BEFORE the frame's style/layout/paint
  steps, so the browser's own style/layout/paint/rasterization of the
  patched SVG happens AFTER the callback and is NOT included in the
  number. (Chunk-4 review #5: an earlier version of this doc claimed
  "rAF fires at the start of the frame in which the new SVG paints" —
  fiction; the measurement never included paint. The ~9.6 ms
  "paint-wait" mean is the wait to the next frame boundary, not paint
  time.) The NFR-2 bound's ~3× headroom (50 ms vs ~17 ms measured)
  absorbs the excluded rasterization/paint work.
- **Measurement container:** rendered VISIBLE-but-OFFSCREEN
  (`position: fixed; left: -10000px`), NOT `display: none`. A hidden
  subtree gets no style/layout work at all, which would make the
  measurement fiction (chunk-4 review #5). The offscreen container is
  a real paintable subtree: the browser does its full work on the
  patched SVG every iteration; only the rasterization timing sits
  outside the measured window (above).
- **Environment:** headless Chromium (Playwright 1.52), desktop
  Linux, production build served via `vite preview`
  (`--mode stress`, built into its own `dist-stress/` outDir so it
  can never pollute the `dist/` the e2e preview serves — chunk-4
  review #3), no CPU throttling. Mobile-device latency is the
  Lighthouse FCP preset's job (01/02 §Tech stack, P3.8 hardening),
  not this gate.
- **Reproduce:** `npm run measure:perf` (builds the stress bundle into
  `dist-stress/`, serves it, drives the harness, prints summary +
  per-iteration totals + phase means, and EXITS NON-ZERO unless the
  verdict is PASS — chunk-4 review #6: the runner is a gate, not
  decoration).

## Decision: SVG vs Canvas (02 Q2) — **SVG stands (finalized)**

02 Q2 resolved SVG as default with the P1.9 stress test as the
validation gate ("fall back to Canvas only if NFR-2 cannot be met").
NFR-2 is met with ~3× headroom, so the gate passes and SVG is
finalized. The renderer-starting-point rationale stands unchanged:
DOM-per-glyph hit-testing for mouse-first editing (FR-3.2.1),
inspectability for the spec-driven workflow, print/PWA paths as
ordinary DOM — with virtualization available as the cheap escalation
path if that ever changes.

## Decision: Web Worker (02 Q3) — **not needed (recorded)**

02 Q3 resolved "no worker by default; benchmark in P1.9 and revisit
only if parsing >1 MB files blocks the main thread". Findings:

- The heaviest main-thread work in the edit path is layout + render:
  ~7.1 ms combined on the 200-measure document — an order of magnitude
  below the 50 ms bound, let alone any blocking threshold.
- There is no TEF parsing in P1 at all (P2.6/P2.7); the Q3 revisit
  trigger does not exist yet.

**Decision: no Web Worker.** Revisit when P2.6/P2.7 land, per the Q3
trigger (parse >1 MB files blocking the main thread) — the measurement
harness and this doc are the baseline to compare against.

## Residual notes for the retrospective

- The stress harness ships as an inert lazy chunk in prod dist (same
  chunk-2 precedent as the render demo): unreachable (`__STRESS_ROUTE__`
  is statically false in prod builds) and absent from the main bundle
  (verified by grep after `npm run build`). Chunk-4 review #11: it is
  additionally EXCLUDED from the service-worker precache manifest
  (`workbox.globIgnores` in vite.config.ts) — precaching an
  unreachable chunk is dead weight shipped to every install. Precache
  went from 8 to 6 entries; the main-bundle grep verification is
  unchanged.
- Judgment call: the harness measures the render path directly rather
  than driving real keyboard events through the editor store — the
  store command adds sub-millisecond overhead (pure object copies +
  zustand set), and the frame-boundary wait dominates it anyway.
