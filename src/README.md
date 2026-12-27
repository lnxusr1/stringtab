# src/

Application code. See `specs/02-architecture.md` §Directory layout for
the planned structure (partial tree — `tests/` and `tools/` live at the
repo root, outside `src/`):

```
core/     framework-agnostic tab model, editing commands, TEF import/export, layout
          (model/, edit/, instruments/, layout/ landed in P1.1–P1.4; tef/ in P2)
app/      UI (components, views, state, storage)
          render/ — P1.5 SVG renderer (fretted): consumes core/layout,
          pure painter + zoom scale transform; dev demo behind #render-demo
server/   (Phase 2) PHP/LAMP API source: auth + songs + account endpoints
workers/  (if any) background workers, e.g. TEF parse off-main-thread
pwa/      service worker glue + manifest assets
styles/   styling
```

`src/core` is pure TypeScript with zero DOM dependencies — enforced by
ESLint (`no-restricted-globals` scoped to `src/core/**`); DOM/SVG code
lives under `src/app` (see `src/core/README.md`).
