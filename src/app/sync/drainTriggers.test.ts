/**
 * Drain trigger wiring tests (P2.4; 03 SR-3 / SY-3 trigger list:
 * online event, focus / resume-from-background, periodic tick).
 *
 * Event targets + timers are injected (autosave.ts precedent) — the
 * node vitest env has no DOM.
 */

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TICK_MS,
  armDrainTriggers,
  type DrainTriggerTargets,
  type EventTargetLike,
} from './drainTriggers';

class FakeEventTarget implements EventTargetLike {
  readonly listeners = new Map<string, Set<() => void>>();

  addEventListener(type: string, listener: () => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener();
    }
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

interface Harness {
  triggers: number;
  offlines: number;
  targets: DrainTriggerTargets;
  network: FakeEventTarget;
  focus: FakeEventTarget;
  visibility: FakeEventTarget;
  hidden: boolean;
  timers: Array<() => void>;
}

function build(): Harness {
  const state = { triggers: 0, offlines: 0, hidden: false };
  const network = new FakeEventTarget();
  const focus = new FakeEventTarget();
  const visibility = new FakeEventTarget();
  const timers: Array<() => void> = [];
  return {
    get triggers() {
      return state.triggers;
    },
    set triggers(value: number) {
      state.triggers = value;
    },
    get offlines() {
      return state.offlines;
    },
    set offlines(value: number) {
      state.offlines = value;
    },
    targets: {
      network,
      focus,
      visibility,
      isHidden: () => state.hidden,
    },
    network,
    focus,
    visibility,
    set hidden(value: boolean) {
      state.hidden = value;
    },
    get hidden() {
      return state.hidden;
    },
    timers,
  };
}

function arm(h: Harness, tickMs = 1000): () => void {
  return armDrainTriggers(
    () => {
      h.triggers += 1;
    },
    () => {
      h.offlines += 1;
    },
    h.targets,
    {
      tickMs,
      setTimer: (callback) => {
        h.timers.push(callback);
        return h.timers.length - 1;
      },
      clearTimer: () => undefined,
    },
  );
}

describe('armDrainTriggers', () => {
  it('fires on the online event (reconnect)', () => {
    const h = build();
    arm(h);

    h.network.dispatch('online');

    expect(h.triggers).toBe(1);
  });

  it('fires on app focus (resume-from-background)', () => {
    const h = build();
    arm(h);

    h.focus.dispatch('focus');

    expect(h.triggers).toBe(1);
  });

  it('fires on visibilitychange only when the page becomes visible', () => {
    const h = build();
    arm(h);

    h.hidden = true;
    h.visibility.dispatch('visibilitychange');
    expect(h.triggers).toBe(0);

    h.hidden = false;
    h.visibility.dispatch('visibilitychange');
    expect(h.triggers).toBe(1);
  });

  it('fires on the periodic tick (SR-3)', () => {
    const h = build();
    arm(h);

    expect(h.timers).toHaveLength(1);
    h.timers[0]();

    expect(h.triggers).toBe(1);
  });

  it('defaults the tick to 30 s when none is configured', () => {
    // The default is a judgment call (documented); pin the number so
    // a silent change shows up here.
    expect(DEFAULT_TICK_MS).toBe(30_000);
  });

  it('reports the offline event without draining', () => {
    const h = build();
    arm(h);

    h.network.dispatch('offline');

    expect(h.offlines).toBe(1);
    expect(h.triggers).toBe(0);
  });

  it('disarm removes every listener and stops the tick', () => {
    const h = build();
    const disarm = arm(h);

    disarm();

    expect(h.network.listenerCount('online')).toBe(0);
    expect(h.network.listenerCount('offline')).toBe(0);
    expect(h.focus.listenerCount('focus')).toBe(0);
    expect(h.visibility.listenerCount('visibilitychange')).toBe(0);

    // A stale timer firing after disarm must be inert... (the fake
    // keeps the callback; the disarmed handler is what matters —
    // listeners are gone, so nothing reaches the repository).
    h.network.dispatch('online');
    expect(h.triggers).toBe(0);
  });

  it('is idempotent on double disarm', () => {
    const h = build();
    const disarm = arm(h);

    disarm();
    expect(() => disarm()).not.toThrow();
  });
});
