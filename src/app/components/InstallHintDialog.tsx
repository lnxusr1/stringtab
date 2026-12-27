/**
 * Manual install hint dialog (P2.10; FR-7.1 + FR-12.1.2 "Install app").
 *
 * The honest fallback for browsers without beforeinstallprompt —
 * iOS Safari never fires it (06/FR-7.1 reading), and a captured
 * prompt can be spent (dismissed once → no re-offer). The copy covers
 * the common manual paths; iOS gets the Share-sheet instructions,
 * every other browser the menu-install guidance. Detection misses
 * degrade to the generic copy, never a dead button.
 */

import { useDismiss } from './useDismiss';
import { useRef } from 'preact/hooks';
import { useInstallState } from '../../pwa/installPrompt';

export function InstallHintDialog() {
  const install = useInstallState();
  const cardRef = useRef<HTMLDivElement>(null);
  useDismiss(cardRef, install.closeHint, install.hintOpen);

  if (!install.hintOpen) {
    return null;
  }

  return (
    <div
      class="settings-backdrop"
      data-testid="install-hint-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="Install StringTab"
    >
      <div class="settings-card" ref={cardRef}>
        <h2 class="settings-title">Install StringTab</h2>
        <div class="install-hint-copy" data-testid="install-hint-copy">
          <p data-testid="install-hint-ios">
            <strong>iPhone / iPad (Safari):</strong> tap the Share button, then
            choose <strong>Add to Home Screen</strong>.
          </p>
          <p data-testid="install-hint-desktop">
            <strong>Desktop browsers:</strong> open the browser menu (⋮ / ⋯) and
            choose <strong>Install</strong> — or look for the install icon in
            the address bar.
          </p>
          <p class="install-hint-why">
            The installed app works offline and opens in its own window. Your
            library lives on the server either way.
          </p>
        </div>
        <div class="settings-actions">
          <button
            type="button"
            data-testid="install-hint-close"
            onClick={install.closeHint}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
