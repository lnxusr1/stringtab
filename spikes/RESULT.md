# P0.1 Framework Spike — Results

Work item: **P0.1** (specs/06-roadmap-and-phases.md) — validates the UI
framework default (**Preact**, specs/02-architecture.md Open Questions Q1)
via the approved tie-breaker.
Outcome: **the spike validates the Preact default.** Verdict at the bottom.

## What was built

The same tiny editor, twice — `preact/` and `svelte/` — each a minimal Vite
app, ~120 lines including HTML (budget: ~150):

- static 8-bar tab as SVG: 6 string lines, 9 barlines, 24 fret numbers from
  a small inline fixture (8 bars × 3 notes as `[string, fret]`; no parser);
- click a fret number to select it;
- edit one fret: digits 0–9 set the value; Shift+↑/Shift+↓ increment /
  decrement (clamped 0–24);
- arrow-key navigation: ←/→ walk notes bar-by-bar; ↑/↓ jump to the
  horizontally nearest note on the adjacent string;
- minimal right-click context menu, two items (Fret +1 / Fret −1); closes on
  action, Escape, or outside click (the ecosystem/context-menu check);
- a `#status` line (bar/string/fret) so tests can observe state.

Input-model note: the work item asks for "arrow up/down **or typing a digit**
changes the number" _and_ "arrow-key navigation moves the selection" — plain
arrows cannot be both. Resolution implemented identically in both frameworks:
plain arrows navigate; Shift+arrows and digits edit.

## Environment

|                                       | version                                       |
| ------------------------------------- | --------------------------------------------- |
| node / npm                            | 22.24.0 / 10.9.9                              |
| vite                                  | 6.4.6                                         |
| preact / @preact/preset-vite          | 10.29.8 / 2.10.6                              |
| svelte / @sveltejs/vite-plugin-svelte | 5.63.0 / 5.1.1                                |
| playwright (checks only)              | 1.66.1 + chromium headless shell 161.0.8219.4 |

## Bundle sizes (production builds)

`npm run build` (vite build, default esbuild minify, one JS chunk per app),
gzipped with level 9 (`npm run measure` → `tests/measure.mjs`):

| app    | JS bundle (raw)                | JS (gzipped) |
| ------ | ------------------------------ | ------------ |
| Preact | 16,112 B (`index-By0QRr_k.js`) | **6,826 B**  |
| Svelte | 46,812 B (`index-C4CLCqdl.js`) | **17,913 B** |

**Delta: Svelte +162.42% vs Preact** (equivalently, Preact is 61.9% smaller;
Svelte is 2.62× Preact). Vite's own report agrees (6.83 kB vs 17.92 kB gzip).
Both fit NFR-3 (initial JS < 250 kB gzipped) with huge headroom.

Context measured during the spike: a bare Svelte 5 "hello world" builds to
10,877 B gzipped (`.min-test/` + `vite.min.config.mjs`; rebuild with
`npx vite build --config vite.min.config.mjs`) — Svelte's runtime floor
alone is ~1.6× Preact's _entire_ application bundle. The Svelte bundle was
inspected module-by-module: no dev-mode code leaked (tree-shaken correctly);
the weight is genuinely the runtime plus the blocks/events/reactivity the
app uses.

## Functional checks — real browser, not DOM simulation

`npm run check:preact` / `npm run check:svelte` run Playwright against
`vite preview`; clicks are real mouse events at the centre of each glyph's
bounding box. **Both apps: 18/18 PASS**, stable across 3 consecutive runs
each (after the fixes below):

- **SVG hit-test toy: PASS both** — 6 scattered notes (0, 5, 8, 13, 17, 22)
  clicked at coordinates; the intended note was selected every time, no
  neighbour bleed, status line matched the fixture.
- **Context-menu check (FR-3.2.1/NFR-4): PASS both** — right-click opens the
  menu at the cursor with 2 items; "Fret +1" mutates the fret; menu closes on
  action and on Escape.
- Keyboard: digit edit, Shift+arrow edit, clamp at 0, ←/→ and ↑/↓ navigation:
  PASS both.

The task permitted a DOM/unit-level fallback for hit-testing; it was not
needed — headless Chromium ran fine.

### Bugs the spike caught (kept on record)

1. **Preact stale-listener race (real bug, fixed in app).** A `useEffect`
   keyed on the selection re-registers the window keydown listener, but
   Preact defers effects by a frame (rAF + timeout — see its
   `afterPaint` scheduling), so a fast click→keypress could edit the
   _previous_ selection. Reproduced deterministically, fixed by registering
   the listener once and routing selection through an eagerly-updated ref.
2. **Inverted edit direction (both apps, first draft; fixed).** Shift+↑
   _decremented_ the fret because the navigation direction constant was
   reused for editing. The checker caught it; fixed with separate named
   `navDir`/`editDir`.
3. **Harness flakiness note.** Back-to-back synthetic CDP input without
   waiting for UI settle produced nondeterministic results (seen on the
   Svelte build; its compiled signal reads were verified live via the
   compiler output, so this was input-delivery interleaving in the harness,
   not app state). The checker now waits for the expected selection class /
   render flush after each input — standard e2e hygiene.

## Dev velocity & ecosystem observations

- **Velocity:** both apps came together fast (about an hour each including
  tests). Svelte's single-file colocation is pleasant; runes
  (`$state`/`$derived`/`$effect`) are concise and deep array mutation
  (`frets[i] = …`) just works. Preact is equally quick; one papercut: hooks
  live in `preact/hooks`, not `preact` (caught by the build immediately).
  Dev servers boot in ~160 ms (Preact + Prefresh HMR; Svelte HMR
  comparable). Svelte's compiler proactively warned about deprecated
  `on:click` syntax — good DX signal either way.
- **Context menus / ecosystem:** neither framework ships a context-menu
  primitive; the spike's DIY menu (~20 lines each) passes the check in both.
  Library pool: Preact reaches the React menu ecosystem (react-contexify,
  Radix context menu, …) through `@preact/compat` — broader, though via a
  compatibility layer. Svelte-native options are fewer and thinner (same
  story for the date pickers Q1 mentions). Slight edge: Preact. Not
  decisive on its own.

## Tie-breaker verdict (02 Q1)

The approved rule: stay on Preact if bundle sizes are within 10% **and** both
frameworks pass the SVG hit-test toy and the context-menu/ecosystem check;
Svelte may overturn only with a demonstrated compile-time win on the
200-measure layout.

- Bundles within 10%? **No.** 17,913 B vs 6,826 B gzipped → **+162.42%**.
- Both pass hit-test toy + context-menu check? **Yes** (18/18 each).
- 200-measure compile-time win demonstrated? **No** — out of scope for this
  toy, and nothing here suggests it would close a 2.6× bundle gap.

**Verdict: stay on Preact.** The spike validates the committed default more
strongly than the tie-breaker required — the 10% band was never in play, and
the only overturn path (200-measure compile-time win) was neither attempted
nor suggested by the evidence. Per the Phase 0 exit criteria, the outcome +
rationale should be recorded in 06 P0.1 / the 02 tech-stack table; that spec
edit is deliberately **not** part of this spike (nothing outside `spikes/`
was modified).

## Reproduce

```sh
cd spikes
npm install
npm run build          # both apps -> preact/dist, svelte/dist
npm run measure        # the bundle numbers above
npm run check:preact   # 18 checks, real browser (needs `npx playwright install chromium`)
npm run check:svelte
npm run dev:preact     # or dev:svelte — dev servers
```

## Files created (all under spikes/)

- `package.json`, `package-lock.json`, `.gitignore`
- `vite.preact.config.mjs`, `vite.svelte.config.mjs`
- `preact/index.html`, `preact/main.jsx`
- `svelte/index.html`, `svelte/main.js`, `svelte/App.svelte`
- `tests/check.mjs` (browser checks), `tests/measure.mjs` (bundle sizes)
- `RESULT.md` (this file)
- `.min-test/` + `vite.min.config.mjs` — optional hello-world baseline for
  the Svelte runtime floor quoted above
