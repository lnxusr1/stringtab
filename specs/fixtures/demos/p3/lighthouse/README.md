# P3.8 Lighthouse first-paint evidence (01 success criterion)

Evidence for the 06 Phase 3 exit criterion **"First paint (FCP) < 2s"**:

> _"First paint (FCP) < 2s on the Moto G Power descriptor ('Slow 4G'
> preset; pinned `lighthouse` version per 02 §Tech stack) and bundle
> within the NFR-3 budget — Lighthouse run recorded (01 success
> criterion; measured in P3.8)."_

## Result: PASS — FCP 754 ms / 753 ms (limit 2000 ms)

| Run | File                 | FCP (display) | FCP (numeric) | Score | fetchTime (UTC)          |
| --- | -------------------- | ------------- | ------------- | ----- | ------------------------ |
| 1   | `fcp-p3-8-run1.json` | 0.8 s         | 754 ms        | 1     | 2026-12-21T23:11:19.192Z |
| 2   | `fcp-p3-8-run2.json` | 0.8 s         | 753 ms        | 1     | 2026-12-21T23:11:27.290Z |

Both runs: `runtimeError: none`, target `http://localhost:4173/`
(`vite preview` serving the production `dist/`).

## Pinned identifiers (01 success criterion; 02 §Tech stack)

- **Metric:** First Contentful Paint (`first-contentful-paint` audit —
  pinned at P0.5; the preset's `onlyAudits` runs nothing else).
- **Lighthouse version:** **13.9.1** (pinned in the lockfile per 02
  §Tech stack; `r.lighthouseVersion` in each JSON).
- **Device descriptor:** **"Moto G Power"** — custom `screenEmulation`
  (412×732 CSS px, dpr 2.625, `mobile: true`), NOT a Lighthouse
  built-in; defined in `tools/lighthouse/preset.cjs` (P0.5).
- **Throttling preset:** **'Slow 4G'** — Chrome DevTools Slow-4G-
  equivalent values (approximation; vendor values shift per release):
  rtt 150 ms, 1638.4 kbit/s down / 768 kbit/s up,
  `throttlingMethod: 'simulate'`, `formFactor: 'mobile'`.
  (Lighthouse 13 normalizes the simulated download throughput in its
  report — the JSON shows the effective 1474.56 kbit/s; the preset's
  declared values are the identifiers of record.)
- **Reproduce:** `npm run build && npm run preview`, then
  `CHROME_PATH=/usr/bin/chromium npm run lh:report` (the script writes
  `.lh-report.json`; the runs above were captured straight into this
  directory with the same preset). The `npm run measure:perf` style
  note applies: nothing else may squat on port 4173.

## Budget companion (NFR-3, same build)

Initial JS (the entry chunk — `dist/index.html` references exactly one
`<script type="module">` and zero `modulepreload` chunks; the
workbox-window chunk is a DYNAMIC import, the dev-route chunks are
lazy and unreachable in prod):

- entry `index-D8ElJs9l.js`: 316,927 B raw / **97.83 kB gzip** (vite
  build report) — NFR-3 budget is < 250 KB: **PASS, 2.5× headroom**.

Full numbers + methodology: `docs/performance-p3-8.md`.
