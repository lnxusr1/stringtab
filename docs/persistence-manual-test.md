# Persistence manual test (P1.8 / SR-3)

The 06 Phase 1 exit criterion for persistence asks for a **documented
manual test + Playwright variant**. This is the manual half — a
two-minute protocol with the two kill variants. The Playwright variant
is `tests/e2e/persistence.spec.ts` (`npm run test:e2e`), which automates
the same protocol against the prod preview build.

## Setup

1. `npm run build && npm run preview` (prod-grade build).
2. Open http://localhost:4173 and confirm the editor shell renders
   with the seed song (title "Seed Riff", tempo 120 BPM).

## Variant 1 — hard kill AFTER the debounce commit

1. Click the tempo **+** stepper (120 → 130 BPM).
2. Wait **≥ 2 s** without touching anything else — the SR-3 trailing
   debounce commits ~2 s after the last edit (watch the IndexedDB
   record change if you like: DevTools → Application → IndexedDB →
   `stringtab` → `songs`).
3. **Hard-kill** the browser process — NOT the close button (that is
   the graceful path, variant 2). Kill the process from the OS task
   manager / `pkill`.
4. Relaunch the browser and reopen http://localhost:4173.

**Expected:** the editor shows **130 BPM** — the debounced write had
already landed before the kill.

## Variant 2 — graceful-close flush, then kill

1. Click the tempo **+** stepper again (130 → 140 BPM).
2. **Immediately** switch to another browser tab (or minimize the
   window). This fires `visibilitychange` with
   `visibilityState === 'hidden'`, and the SR-3 flush hook commits
   inside the debounce window.
3. Hard-kill the browser process (as in variant 1).
4. Relaunch and reopen http://localhost:4173.

**Expected:** the editor shows **140 BPM** — the flush hook committed
before the debounce window elapsed.

## Accepted residual (documented, NOT gated)

Edit, then hard-kill **within** the 2 s debounce window: the last
edit is LOST. No hook can run on a hard kill, and the trailing
debounce means the commit is deferred — this is the accepted residual
per the 06 Phase 1 exit criteria. Do not file it as a bug; the fix
lands with the P2.4 sync outbox (every edit becomes a durable
outbox entry instead of a 2 s-later cache write).
