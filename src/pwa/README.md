# src/pwa — service-worker glue + manifest assets

The glue is `vite-plugin-pwa` configured in `vite.config.ts`
(devOptions enabled so `npm run dev` serves offline); manifest icons
live in `public/brand/`.

## Installable-app icons (P2.14 review item 4; 06 P2 exit criterion)

- **The icon set** is declared ONCE in `icons.ts` (`MANIFEST_ICONS` +
  `APPLE_TOUCH_ICON`): `vite.config.ts` builds the manifest from it,
  `icons.test.ts` pins the committed artifacts against it (existence
  - IHDR dimensions + the index.html apple-touch-icon link).
- **Why not just the SVG:** desktop installability wants raster icons
  (192 + 512, maskable recommended); iOS Safari never fires
  beforeinstallprompt (the InstallHintDialog is the manual path) and
  wants an opaque 180px apple-touch-icon for the Add-to-Home-Screen
  tile. The shipped set: `icon.svg` (favicon) + `icon-192.png` +
  `icon-512.png` + `icon-maskable-512.png` (full-bleed, glyph scaled
  into the 80% safe zone) + `apple-touch-icon-180.png`.
- **Generation:** `npm run icons:generate`
  (`tools/icons/generate-png-icons.mjs`) — dependency-free, hand-rolled
  PNG encoder (IHDR/IDAT/IEND + CRC32 + node:zlib) drawing the SVG's
  geometry with 4x4 supersampling. Deterministic by construction
  (fixed samples/settings, no timestamps; the script self-checks by
  rendering twice and failing on any difference). Re-run only when
  `public/brand/icon.svg` geometry changes; the committed PNGs are the
  shipped source of truth.

## P2.10 wiring (FR-7.1 / FR-7.4 / FR-12.1.2)

- **registerType: 'prompt'** — a new service worker installs but does
  NOT take control on its own; the update toast is the consent moment.
  (The P0.5 'autoUpdate' default silently reloads mid-session — no
  toast, no consent. First-visit offline boot is unaffected: with no
  prior controller the fresh worker activates immediately after
  install; prompt defers only UPDATES.)
- **registerApp.ts** — the `virtual:pwa-register` glue: `onNeedRefresh`
  → `updateStore`; the registerSW-returned updater becomes the toast's
  "Reload now" path (`applyPwaUpdate`).
- **updateStore.ts** — the toast state (zustand) + the reloader holder.
- **installPrompt.ts** — the beforeinstallprompt capture (the
  preventDefault is mandatory: the event is kept for the header
  "Install app" action instead of the browser's arbitrary-timing
  mini-infobar), appinstalled clearing, standalone/iOS detection, the
  tracker holder. iOS Safari never fires the event — the manual-install
  hint (InstallHintDialog) is the honest fallback; the button is never
  dead.
- The toast + shortcut overlay mount beside `<App/>` in main.tsx
  (route-independent global overlays).

## Gotchas (e2e-proven)

- **Playwright route interception does NOT cover the SW script update
  fetch** (browser-initiated, not page-initiated — verified: zero
  route hits on `registration.update()`). The update-toast e2e
  therefore simulates the version bump by mutating the SERVED
  `dist/sw.js` (functionally inert comment; restored in `finally`).
- The sync-status widget lives in the editor's status bar — e2e
  assertions on it only run on routes that carry it.
- Offline boot proof: first visit → SW active → reload (control) →
  `context.setOffline(true)` → reload → app boots from the SW cache
  (`tests/e2e/pwa.spec.ts`).
