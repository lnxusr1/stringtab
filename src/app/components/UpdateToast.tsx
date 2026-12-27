/**
 * PWA update toast (P2.10; FR-7.1 "'updated' toast on new version").
 *
 * Shows when a new service worker is installed and waiting
 * (registerType 'prompt' — src/pwa/registerApp.ts maps onNeedRefresh
 * onto the store). "Reload now" hands the waiting worker the
 * skipWaiting message (the plugin's updater): it activates, takes
 * control, and the page reloads onto the new version. "Later"
 * dismisses until the next update check — the update is never forced
 * mid-session.
 */

import { applyPwaUpdate, usePwaUpdateState } from '../../pwa/updateStore';

export function UpdateToast() {
  const update = usePwaUpdateState();

  if (!update.updateAvailable) {
    return null;
  }

  return (
    <div class="update-toast" role="status" data-testid="update-toast">
      <span>A new version of StringTab is available.</span>
      <span class="update-toast-actions">
        <button
          type="button"
          data-testid="update-toast-reload"
          onClick={() => void applyPwaUpdate()}
        >
          Reload now
        </button>
        <button
          type="button"
          data-testid="update-toast-dismiss"
          onClick={update.dismissUpdate}
        >
          Later
        </button>
      </span>
    </div>
  );
}
