/**
 * Service-worker registration glue (P2.10; FR-7.1).
 *
 * Thin on purpose: the plugin's virtual:pwa-register module owns the
 * workbox-window lifecycle (register → installed → waiting →
 * update). This module maps its callbacks onto the app's UI state:
 *
 *  - onNeedRefresh → the update toast (updateStore);
 *  - the returned updater → applyPwaUpdate's reload path.
 *
 * registerType is 'prompt' (vite.config.ts): the waiting worker does
 * NOT take control on its own — the toast is the consent moment.
 * First-visit offline boot is unaffected: with no prior controller
 * the fresh worker activates immediately after install (the e2e in
 * tests/e2e/pwa.spec.ts proves the whole chain).
 *
 * The 'serviceWorker' in navigator guard keeps non-SW environments
 * (old browsers, the node test env) honest: no registration, no
 * toast, the app simply runs without the offline shell.
 */

import { registerSW } from 'virtual:pwa-register';
import { markUpdateAvailable, setUpdateApplier } from './updateStore';

export function startPwaRegistration(): void {
  if (!('serviceWorker' in navigator)) {
    return;
  }
  const updateServiceWorker = registerSW({
    onNeedRefresh: () => {
      markUpdateAvailable();
    },
    onRegisterError: (error) => {
      // Registration failures degrade to "no offline shell" — the
      // app still runs; the console carries the honest detail.
      console.error('Service worker registration failed', error);
    },
  });
  setUpdateApplier(() => updateServiceWorker());
}
