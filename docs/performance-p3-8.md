# P3.8 — v1.0 hardening performance evidence (NFR-2 re-check + NFR-3 + FCP)

Status: **final** (P3.8 work item, last implementation chunk of
phase/3-notation-sharing-polish). Gate document per 06 Phase 3 exit
criteria and 01 success criterion:

> _"First paint (FCP) < 2s on the Moto G Power descriptor ('Slow 4G'
> preset; pinned `lighthouse` version per 02 §Tech stack) and bundle
> within the NFR-3 budget — Lighthouse run recorded (01 success
> criterion; measured in P3.8)."_ — plus 06 P3.8's own wording:
> _"performance re-check on a large multi-track song"_.

Supersedes nothing — `docs/performance-p1-9.md` remains the P1.9
record; this doc is the P3.8 re-check against it.

## NFR-2 verdict: **PASS** (single-track re-check + multi-track re-check)

> NFR-2 (02): keystroke-to-render < 50 ms for documents of up to 200
> measures (inclusive).

| Run                              | p50     | p95     | **max**     | mean    | bound | verdict  |
| -------------------------------- | ------- | ------- | ----------- | ------- | ----- | -------- |
| Single-track re-check (P1.9 doc) | 16.6 ms | 16.9 ms | **17.1 ms** | 16.7 ms | 50 ms | **PASS** |
| **Multi-track re-check (P3.8)**  | 22.1 ms | 27.1 ms | **34.3 ms** | 22.7 ms | 50 ms | **PASS** |

Both runs: 40 counted iterations (5 warmup discarded), strict read
(every counted iteration < bound) — the gate semantics of
`tools/perf/measure-stress.mjs` (chunk-4 review #6).

- The single-track re-check reproduces the P1.9 record (16.6/16.8/17.0)
  within the ±0.2 ms stability band P1.9 itself measured — the
  methodology is byte-identical (the multi-track edit rotation pins to
  track 0 when `tracks.length === 1`), so the numbers are comparable.
- The multi-track document is 3× the note load (guitar 6 strings +
  mandolin 8 strings/4 courses + banjo 5 strings/2 courses + drone —
  the P3.4 mixed-instrument shapes at the NFR-2 measure count, ~2400
  notes) yet stays under the bound with 1.5× headroom. The render
  phase doubles (7.4 → 14.7 ms mean): the simulated keystroke rotates
  across tracks, so the preact diff churns between different
  string-line counts each iteration, and the mandolin carries 8 lines.
  Layout itself is unchanged (~0.2 ms mean) — the per-track render
  path is what scales, and it scales fine.
- **No mitigation applied** (06 P3.8: mitigate OR record with
  evidence): the re-check does not miss, so the documented fallback
  (per-system virtualization, `docs/renderer-starting-point.md`)
  remains unimplemented — still the escalation path if denser notation
  ever pushes past the bound.

### Multi-track methodology deltas (everything else per P1.9)

- **Document:** `buildMultiTrackStressDocument()`
  (`src/app/render/stressDocument.ts`) — 3 tracks × 200 measures,
  registry-exact tuning geometry, deterministic; pinned by
  `stressDocument.test.ts` (determinism, trio shape, string-range
  bounds, §18e overfull-guard layout on all three instrument shapes).
- **Keystroke rotation:** the simulated edit rotates across the
  document's tracks (`iteration % tracks.length`) and the measured
  layout/render target is the EDITED track — what the app actually
  re-renders per keystroke (FR-12.3.4: the editor shows one track at
  a time; the layout memo re-runs for the edited track, never its
  siblings). The immutable document update rides outside the measured
  window exactly as in P1.9; its multi-track cost is the tracks-array
  map (O(3)) — negligible against the bound.
- **Reproduce:** `npm run measure:perf` (single) /
  `npm run measure:perf -- --multi-track` (multi).

## NFR-3 verdict: **PASS** (initial JS gzipped 97.83 kB < 250 KB)

> NFR-3 (02): Bundle: initial JS gzipped < 250 KB.

Measured on the production build (`npm run build`, commit under test).
Gzip methodology: `node:zlib` `gzipSync` (level 6). The `gzip` CLI
reports 97.59 kB for the same bytes; the verdict (PASS, 2.5× headroom)
is robust to either method — record the tool when citing this number.

| Asset                                             | Raw       | Gzip         |
| ------------------------------------------------- | --------- | ------------ |
| `index-D8ElJs9l.js` (entry — the ONLY initial JS) | 316,927 B | **97.83 kB** |

- **Initial JS = the entry chunk alone.** `dist/index.html` references
  exactly one `<script type="module">` and zero `modulepreload`
  chunks; the workbox-window chunk (5.75 kB raw) is a DYNAMIC import
  from the entry, and the dev-route chunks (DevRenderDemo /
  StressTestView / ValidationSongsView) are lazy + unreachable in
  prod (`__STRESS_ROUTE__`/DEV gates statically false; main-bundle
  grep-verified — the harness marker lives only in the inert lazy
  chunk, P1.9 precedent).
- Budget headroom: **2.5×** — no cuts needed (lazy routes and friends
  are already in place from earlier phases; nothing to do).
- For scale: precache manifest 341.46 KiB total (9 entries incl. the
  icon set) — precache is offline-hygiene weight, not initial-request
  weight; NFR-3 governs the initial request.

## 01 success criterion verdict: **PASS** (FCP 754 ms < 2000 ms)

Lighthouse run against the prod preview (`vite preview` on
`http://localhost:4173/`, serving `dist/`):

| Run | FCP (numeric) | Score | fetchTime (UTC)          |
| --- | ------------- | ----- | ------------------------ |
| 1   | 754 ms        | 1     | 2026-12-21T23:11:19.192Z |
| 2   | 753 ms        | 1     | 2026-12-21T23:11:27.290Z |

Pinned identifiers (01 success criterion; 02 §Tech stack):

- **Metric:** First Contentful Paint (pinned P0.5 — the preset's
  `onlyAudits` runs nothing else).
- **Lighthouse version:** **13.9.1** (lockfile-pinned per 02
  §Tech stack; `lighthouseVersion` in each JSON artifact).
- **Device descriptor:** **"Moto G Power"** — custom `screenEmulation`
  412×732 @ dpr 2.625 (`tools/lighthouse/preset.cjs`, P0.5; not a
  Lighthouse built-in).
- **Throttling preset:** **'Slow 4G'** — rtt 150 ms, 1638.4/768
  kbit/s, `throttlingMethod: 'simulate'`, `formFactor: 'mobile'`.
  (Lighthouse 13 normalizes the simulated download throughput in its
  report — the artifacts show the effective 1474.56 kbit/s; the
  preset's declared values are the identifiers of record.)

JSON artifacts + reproduce instructions:
`specs/fixtures/demos/p3/lighthouse/README.md`. Both runs:
`runtimeError: none`. Headroom: **2.6×** under the 2 s bound — the
app shell's first paint is nowhere near the budget; no render-path or
bundle work was needed.

## Environment note

Headless Chromium (Playwright 1.52) / system Chromium 156.0.8078.149
for Lighthouse (`CHROME_PATH=/usr/bin/chromium`), desktop Linux, no
CPU throttling beyond the preset's `simulate` method. The repo has no
remote (P0 precedent) — these runs are recorded LOCALLY as the gate
evidence, same as every phase gate since P0.
