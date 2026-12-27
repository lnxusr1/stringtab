# src/core — framework-agnostic core (02 §Directory layout)

Pure TypeScript, zero DOM dependencies — enforced, not just conventional:
ESLint's `no-restricted-globals` rule (scoped to `src/core/**` in
`eslint.config.js`) blocks window/document/localStorage/fetch/navigator
and friends (P1 review item 9).

Status per 06:

- `model/` — document model (P1.1 ✓): Song/TabDocument/Track/Measure/Voice/
  Note types per 03; TEF-semantic durations (base + dots + triplet, aligned
  per `specs/tef-format-notes.md` §6/§13); validation helpers.
- `edit/` — commands/undo (P1.3 ✓): `Command` interface (UR-1), per-song
  undo stacks with the 200-entry cap and 500ms typing coalescing (UR-2),
  in-memory only (UR-3).
- `instruments/` — instrument registry + presets (P1.2 ✓): guitar, bass,
  mandolin (course pairing pinned), banjo (drone pinned per notes §8);
  custom-tuning data model (FR-8.1.3); `registerInstrument` is the 02
  extension point.
- `tef/` — parser/serializer (P2.6/P2.7; dialect per 04).
- `layout/` — layout engine (P1.4 ✓): measure→system line-breaking,
  slot grid + snap math (FR-12.4.1), ruler reflow with system breaks
  (FR-12.4.2), bar-line/system-gutter geometry (FR-12.7.1–2), course/
  drone line ordering derived from `courses`/`droneString` (never raw
  index order — chunk-1 invariant), pure glyph/beam geometry. Golden
  snapshots in `__snapshots__/` — update deliberately (`vitest -u`).
  Zoom is a renderer concern (scale transform, P1.5) and never
  re-runs layout, so zoom cannot cause reflow (FR-3.4.3).
- `util/` — small pure helpers (slug per FR-1.2.5).

Tests are colocated (`*.test.ts`, Vitest); see the per-module test files.
