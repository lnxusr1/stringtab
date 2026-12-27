/**
 * PWA install-prompt capture tests (P2.10; FR-7.1 + FR-12.1.2).
 *
 * The tracker is dependency-injected (target + platform read), so the
 * whole capture/prompt/dismiss lifecycle runs headless against a fake
 * EventTarget. The store is module-level — tests reset it between
 * cases.
 */

import { afterEach, describe, expect, it } from 'vitest';
import {
  createInstallPromptTracker,
  installStore,
  readInstallPlatform,
  setInstallTracker,
  getInstallTracker,
  type BeforeInstallPromptEvent,
} from './installPrompt';

/** Minimal EventTarget fake with typed dispatch (the real event's
 *  prompt/userChoice surface is faked per test). */
class FakeTarget {
  readonly listeners = new Map<string, Set<(event: Event) => void>>();

  addEventListener(type: string, listener: (event: Event) => void): void {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }
    this.listeners.get(type)!.add(listener);
  }

  removeEventListener(type: string, listener: (event: Event) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatchEvent(event: Event): boolean {
    for (const listener of this.listeners.get(event.type) ?? []) {
      listener(event);
    }
    return true;
  }
}

function fakePromptEvent(outcome: 'accepted' | 'dismissed'): {
  event: BeforeInstallPromptEvent;
  prompted: () => Promise<boolean>;
  prevented: () => boolean;
} {
  let promptCalled = false;
  // A REAL Event (cancelable) with the platform's extra surface
  // attached — dispatchEvent keys on event.type, and preventDefault
  // needs the cancelable flag to be meaningful.
  const event = new Event('beforeinstallprompt', { cancelable: true });
  Object.assign(event, {
    prompt: async () => {
      promptCalled = true;
    },
    userChoice: Promise.resolve({ outcome }),
  });
  return {
    event: event as BeforeInstallPromptEvent,
    prompted: async () => promptCalled,
    prevented: () => event.defaultPrevented,
  };
}

afterEach(() => {
  installStore.getState().setCanInstall(false);
  installStore.getState().closeHint();
  setInstallTracker(null);
});

describe('createInstallPromptTracker', () => {
  it('captures beforeinstallprompt (preventDefault + store flag)', () => {
    const target = new FakeTarget();
    const tracker = createInstallPromptTracker({ target });
    tracker.start();

    const { event, prevented } = fakePromptEvent('accepted');
    target.dispatchEvent(event);

    expect(prevented()).toBe(true); // the capture is mandatory
    expect(installStore.getState().canInstall).toBe(true);
    expect(tracker.getDeferredPrompt()).toBe(event);
  });

  it('start() is idempotent (one listener per type)', () => {
    const target = new FakeTarget();
    const tracker = createInstallPromptTracker({ target });
    tracker.start();
    tracker.start();
    expect(target.listeners.get('beforeinstallprompt')?.size).toBe(1);
  });

  it('promptInstall fires the prompt and reports the outcome', async () => {
    const target = new FakeTarget();
    const tracker = createInstallPromptTracker({ target });
    tracker.start();

    const { event, prompted } = fakePromptEvent('accepted');
    target.dispatchEvent(event);

    const outcome = await tracker.promptInstall();

    expect(outcome).toBe('accepted');
    expect(await prompted()).toBe(true);
    // The prompt is spent: no re-offer, store flag cleared.
    expect(tracker.getDeferredPrompt()).toBeNull();
    expect(installStore.getState().canInstall).toBe(false);
    expect(await tracker.promptInstall()).toBe('unavailable');
  });

  it('promptInstall reports a dismissed choice', async () => {
    const target = new FakeTarget();
    const tracker = createInstallPromptTracker({ target });
    tracker.start();

    const { event } = fakePromptEvent('dismissed');
    target.dispatchEvent(event);

    expect(await tracker.promptInstall()).toBe('dismissed');
  });

  it('promptInstall without a captured prompt is "unavailable"', async () => {
    const tracker = createInstallPromptTracker({ target: new FakeTarget() });
    expect(await tracker.promptInstall()).toBe('unavailable');
  });

  it('appinstalled clears the captured prompt', () => {
    const target = new FakeTarget();
    const tracker = createInstallPromptTracker({ target });
    tracker.start();

    const { event } = fakePromptEvent('accepted');
    target.dispatchEvent(event);
    target.dispatchEvent(new Event('appinstalled'));

    expect(tracker.getDeferredPrompt()).toBeNull();
    expect(installStore.getState().canInstall).toBe(false);
  });

  it('stop() detaches the listeners', () => {
    const target = new FakeTarget();
    const tracker = createInstallPromptTracker({ target });
    tracker.start();
    tracker.stop();

    const { event } = fakePromptEvent('accepted');
    target.dispatchEvent(event);

    // Nothing captured — the listener is gone.
    expect(tracker.getDeferredPrompt()).toBeNull();
    expect(installStore.getState().canInstall).toBe(false);
  });

  it('a throwing prompt() degrades to "unavailable"', async () => {
    const target = new FakeTarget();
    const tracker = createInstallPromptTracker({ target });
    tracker.start();

    const broken = new Event('beforeinstallprompt', { cancelable: true });
    Object.assign(broken, {
      prompt: async () => {
        throw new Error('platform refused');
      },
      userChoice: Promise.resolve({ outcome: 'accepted' as const }),
    });
    target.dispatchEvent(broken);

    expect(await tracker.promptInstall()).toBe('unavailable');
  });
});

describe('setInstallTracker / getInstallTracker (the app holder)', () => {
  it('round-trips the active tracker', () => {
    const tracker = createInstallPromptTracker({ target: new FakeTarget() });
    setInstallTracker(tracker);
    expect(getInstallTracker()).toBe(tracker);
    setInstallTracker(null);
    expect(getInstallTracker()).toBeNull();
  });
});

describe('readInstallPlatform', () => {
  it('reads the node environment honestly (nothing installed, not iOS)', () => {
    // The node test env has no matchMedia/standalone — the honest
    // read is "not installed, not iOS" (the browser paths are e2e's).
    const info = readInstallPlatform();
    expect(info.standalone).toBe(false);
    expect(typeof info.iOS).toBe('boolean');
  });
});
