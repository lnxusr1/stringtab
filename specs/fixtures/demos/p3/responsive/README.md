# P3.6 responsive & touch-entry captures

Evidence for the 06 Phase 3 exit criterion **"Responsive"**:
_"full editing flow usable on a phone-width viewport (touch capture
evidence); 05 Q1 fret-pad usability pass bar met (5 users place 10
notes error-free; recorded as P3.6 exit evidence); print stylesheet
produces a sane PDF via browser print."_

Regenerate with `npm run demo:p3responsive` (prod preview build,
390×844 viewport, `hasTouch` + `isMobile` context — every interaction
is a real touchscreen tap, never a synthetic mouse click).

## THE 05 Q1 PASS BAR — STATUS: WAIVED BY OWNER (P3 gate, 2026-12-21)

The bar ("5 users place 10 notes error-free on a phone-width
viewport") is an **owner-run usability check** — no driver can conjure
five users. The P3.6 chunk report recorded the bar as
**PENDING-OWNER**; the owner answered at the P3 gate review: the bar
is **WAIVED** on the committed prototype evidence below — a gate-
process step 4 owner-approved exception. The verbatim decision +
evidence pointers live in 06's Phase 3 retrospective + the Responsive
exit box (the chunk-report status above is superseded, not rewritten).
The captures below are the PROTOTYPE evidence the waiver rests on (the
driver proves the flow works end-to-end under real touch semantics:
ten tap cycles, slot tap → fret tap, each asserted against the selected
glyph).

## Capture inventory

| File                             | What it proves                                                                                                                                                                                                                                                                  |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `p3-r-01-phone-shell.png`        | The phone-width reflow: header wraps (identity row + document-actions row), toolbar wraps with the fret-pad toggle, canvas full-bleed, status bar wraps. The fret pad auto-opened on entering the narrow breakpoint (discoverability for the usability check).                  |
| `p3-r-02-fret-pad-targets.png`   | The pad dock (element capture): two static rows, 13 buttons (frets 0–12), 44×44 CSS px targets (Apple HIG floor — recorded judgment call; seven 48px buttons do not fit 390px). No scroll: scroll + mis-taps is how notes land on the wrong fret, and the Q1 bar is error-free. |
| `p3-r-03-touch-entry-midway.png` | Mid-flow: five tap cycles done (slot tap places + selects; fret button sets the selected note — FR-3.2.3 auto-fill completed each measure).                                                                                                                                     |
| `p3-r-04-ten-notes-placed.png`   | Ten touch cycles done: the pad header names the last target (`m13 · note 1 · string D`) and the last fret button is the one just tapped. Ten placements ride m1 + nine inserted measures (auto-fill gives one placement per measure).                                           |
| `p3-r-05-sidebar-drawer.png`     | The sidebar as a summoned drawer at phone width (the ☰ toggle; the store's visibility IS the drawer state).                                                                                                                                                                    |
| `p3-r-06-phone-light-theme.png`  | FR-7.3 on the reflow: the light theme at phone width (chrome tokens + score palette follow).                                                                                                                                                                                    |

## Design notes (judgment calls, recorded)

- **Breakpoint:** 700px (`NARROW_VIEWPORT_QUERY` in EditorShell) —
  between phone and tablet-portrait widths; 05 pins none.
- **Pad flow:** the STRING comes from the canvas tap (the existing
  place/select flow); the pad edits the selection's FRET. One gesture
  per concern; no string picker duplicating the canvas.
- **Auto-open:** entering phone width closes the drawer (canvas
  first) and opens the pad (the usability check needs it
  discoverable); a manual toggle afterwards is never fought (the
  effect guards on the transition).
- **Fret range:** 0–12 prototype cap — 05 pins no range; the model is
  unbounded.
- **Sub-364px escape hatch (P3.6 review nit):** the two-static-rows
  guarantee holds at ≥ 364px viewport (7×44px targets + 6×6px gaps +
  20px pad padding). Below that — e.g. a 320px iPhone SE — the first
  row WRAPS (`flex-wrap`) instead of overflowing: every target stays
  reachable at the 44px floor, and the no-scroll rule (scroll +
  mis-taps is the failure mode) survives. The recorded judgment
  targets 390px phones; 320px degrades by wrapping, never by scroll.
  Pinned by the 320px e2e (p36-polish.spec.ts).
- **Drawer dismissal (P3.6 review nit):** the sidebar drawer dismisses
  on a BACKDROP tap (a scrim under the drawer, phone width only) —
  the ☰ toggle is no longer the only way out.
