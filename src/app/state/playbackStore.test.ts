/**
 * Playback store pins (P4.1) — the transport UI state: defaults,
 * toggle semantics, and the controller-owned setPlaying.
 */

import { describe, expect, it } from 'vitest';
import { createPlaybackStore } from './playbackStore';

describe('createPlaybackStore', () => {
  it('boots stopped with metronome and loop off', () => {
    // GIVEN a fresh store:
    const store = createPlaybackStore();

    // WHEN inspected,
    const state = store.getState();

    // THEN the transport is stopped and both toggles are off (the
    // mockup shows plain transport buttons; 05 pins no defaults):
    expect(state.isPlaying).toBe(false);
    expect(state.metronomeEnabled).toBe(false);
    expect(state.loopEnabled).toBe(false);
  });

  it('toggles metronome and loop independently', () => {
    // GIVEN a fresh store:
    const store = createPlaybackStore();

    // WHEN the metronome toggles twice,
    store.getState().toggleMetronome();
    expect(store.getState().metronomeEnabled).toBe(true);
    store.getState().toggleMetronome();

    // THEN it returns off, and the loop flag never moved:
    expect(store.getState().metronomeEnabled).toBe(false);
    expect(store.getState().loopEnabled).toBe(false);

    // WHEN the loop toggles,
    store.getState().toggleLoop();

    // THEN only the loop flag moved:
    expect(store.getState().loopEnabled).toBe(true);
    expect(store.getState().metronomeEnabled).toBe(false);
  });

  it('setPlaying is the engine verdict channel', () => {
    // GIVEN a fresh store:
    const store = createPlaybackStore();

    // WHEN the controller reports a successful start,
    store.getState().setPlaying(true);

    // THEN the store says playing; a timeline-end report says
    // stopped again:
    expect(store.getState().isPlaying).toBe(true);
    store.getState().setPlaying(false);
    expect(store.getState().isPlaying).toBe(false);
  });

  it('every mutation notifies subscribers', () => {
    // GIVEN a store with a listener:
    const store = createPlaybackStore();
    let notifications = 0;
    const unsubscribe = store.subscribe(() => {
      notifications += 1;
    });

    // WHEN each action fires,
    store.getState().setPlaying(true);
    store.getState().toggleMetronome();
    store.getState().toggleLoop();
    unsubscribe();

    // THEN every action notified (the UI binding rides this):
    expect(notifications).toBe(3);
  });
});
