# Renderer starting point (P0.7 — preliminary note)

Preliminary comparison per 06 P0.7; the final call lands in P1.9 with the
200-measure stress document (NFR-2 < 50 ms keystroke-to-render).

## SVG (chosen default per 02 Q2)

- **Pros:** DOM nodes per glyph/line → hit-testing for mouse-first editing
  (FR-3.2.1) is native (`elementFromPoint`, per-element events, CSS
  hover/selection styling); inspectable in devtools (helps the probe-driven
  TEF work and demos); print stylesheet and PWA precache treat it as
  ordinary DOM; accessible text selection per element where we want it.
- **Cons:** per-node DOM cost scales with note count; a 200-measure
  stress doc (~thousands of nodes) may drop frames on low-end devices —
  the P1.9 stress test is the gate; virtualization (render only visible
  systems) is the known mitigation.

## Canvas

- **Pros:** single surface, trivially cheap at high note counts; full
  control of glyphs (beam/stem drawing without DOM hacks).
- **Cons:** hit-testing is manual (we must rebuild spatial indices for
  click-to-select and the context menu, FR-3.2.1/NFR-4); text rendering
  and print/export paths diverge from DOM; accessibility story weaker;
  devtools opacity slows the spec-driven workflow.

## Verdict (preliminary)

Start with **SVG** (02 Q2 default): editing ergonomics and inspectability
outweigh raw throughput for the P1 feature set, and virtualization gives a
cheap path if P1.9 shows stress failures. Revisit Canvas only if the P1.9
stress document misses NFR-2 even with virtualized systems. The layout
engine (P1.4) is renderer-agnostic by design (02), so the switch cost
stays contained to the renderer module.

Spike evidence (P0.1): both framework spikes rendered the static 8-bar tab
in SVG with real click hit-testing passing 18/18 in headless Chromium —
SVG hit-testing is confirmed ergonomic in practice.
