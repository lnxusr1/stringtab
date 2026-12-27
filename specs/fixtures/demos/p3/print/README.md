# P3.6 print evidence

Evidence for the 06 Phase 3 exit criterion **"Responsive"**, third
clause: _"print stylesheet produces a sane PDF via browser print"_
(FR-7.2/FR-7.3, FR-12.1.2 Print slot, FR-3.4.3).

Regenerate with `npm run demo:p3print` (prod preview build; headless
Chromium `page.pdf`).

## Inventory

| File                 | What it is                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `song-print.pdf`     | The artifact: headless print-to-pdf of the prod editor (seed song). A4, 12.7mm margins, one page carrying four systems (one per measure at print width — systems re-wrap at A4 content width, 698px). Assertions in the driver: non-trivial size, ≥1 page object, print-media chrome hidden (computed-style probe), print color-scheme light (computed-style probe — see below). |
| `p3-print-media.png` | The visual check: the print MEDIA screenshot (chrome zones hidden, score alone, light palette forced — paper is white).                                                                                                                                                                                                                                                          |

## How the print path works

- `app.css @media print`: the chrome-hide list (header/toolbar/
  statusbar/sidebar/fret-pad/error banner/dialogs/overlays) + the
  per-system page-break guarantee (`break-inside: avoid` on each
  print system block) + `@page { margin: 12.7mm }` + the print
  color-scheme fix (below).
- `render/PrintScore.tsx`: the print render path — a SECOND layout at
  print width (module-constant options, stable memo deps) and one svg
  block per system (the screen score is a single tall svg, which
  paginates wherever the browser feels like cutting it). The palette
  is forced light (judgment call, recorded).
- The screen score stays untouched: `.canvas-zone` hides in print,
  `.print-score` shows — the print path never reflows the editing
  surface (FR-3.4.3 zoom-neutrality preserved).

## The print color scheme (P3.6 review item 2)

`:root` carries `color-scheme: dark` (the app's default theme), and
the browser's page-margin canvas follows the document color-scheme:
the dark value painted a dark RING around the white page in
print-to-pdf even with `html/body { background: #ffffff }` inside
`@media print` (the reviewer verified the ring empirically on the
first capture). The print medium now forces `:root { color-scheme:
light }`; the driver and the e2e print test pin it with a
computed-style probe under print-media emulation.

The regenerated artifact was pixel-verified manually: rasterizing
`song-print.pdf` (poppler `pdftoppm`, 72dpi) and sampling the four
corner pixels shows the white page canvas — the pre-fix artifact
showed the dark canvas. The pixel sampling stays OUT of the portable
suite (it depends on poppler-utils on the host); the computed-style
probe is the regression guard, this note is the empirical record.

## Known limits (recorded)

- Systems never split across pages (`break-inside: avoid`) — a system
  taller than the page content would overflow; at real song widths
  systems are ~150-200px against ~1027px of content height, so this
  is theoretical.
- The browser print dialog's own margin setting can override `@page`;
  the artifact's margins come from the driver's explicit `margin`.
