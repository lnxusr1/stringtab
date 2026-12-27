# P3.3 chord showcase — capture record

Phase-record captures for the 06 Phase 3 exit criterion P3.3 ("Chords:
FR-11.1–11.4 demoable; diagrams render for ≥20 common shapes"). The
RENDERING/UX half is what these captures prove; the TEF half is proven
by `src/core/tef/chord-roundtrip.test.ts` + the sync suite's chord
import/export test (`tests/e2e-sync/tef-import-export.spec.ts`).

Regenerate (deterministic: inline fixture data, fixed 1440×900
viewport, prod preview build):

```sh
npm run build && npm run demo:p3chords
```

The script (`tools/demos/p3-chords.mjs`) injects its INLINE showcase
document (a 4-measure guitar riff + five chord symbols — small enough
not to warrant a committed fixture, unlike the technique showcase)
through the REAL hydration path (IndexedDB working-song record — the
P1 walkthrough precedent) and asserts the symbol counts/ids as it
captures (the assertions ARE the FR-11.1/FR-12.7.3 evidence; a render
regression fails the capture run, not just the pixels).

## Capture inventory

| File                              | Proves                                                                                                                                         |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `p3-01-chord-showcase-full.png`   | FR-11.1/FR-12.7.3 — five symbols (Em/G/D/C/Am) rendered at their beat positions above the staff, chord band between ruler and technique band   |
| `p3-02-chord-library-sidebar.png` | FR-11.2/FR-12.3.1 — the collapsed-by-default sidebar section expanded: the ≥20-shape diagram grid (SVG fret boxes)                             |
| `p3-03-chord-armed-sidebar.png`   | FR-12.3.1 click-to-insert — the armed state (hint line + pressed button); the script then places the symbol on the score and asserts it landed |
| `p3-04-chord-dialog-invalid.png`  | FR-11.1 entry — the grammar rejection (error line + disabled OK) on non-chord input                                                            |
| `p3-05-chord-dialog-preview.png`  | FR-11.1/FR-11.2 — the entry dialog with a library symbol: the built-in diagram preview                                                         |

## Known residuals visible in the captures

None of the captures exercises the polyphonic-source gap (recorded in
`specs/tef-format-notes.md` §18e): the showcase document is
grid-legal by construction, like the synthetic chord fixtures.
