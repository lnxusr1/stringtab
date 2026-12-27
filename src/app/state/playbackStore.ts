/**
 * Playback UI store (P4.1; FR-12.2.1 transport, mini-spec §P4.1).
 *
 * Vanilla zustand (the editorStore convention): plain state + the
 * transport's toggle semantics, zero React/Preact coupling. The
 * AUDIO side lives in ../playback/ (engine + controller); this store
 * is the UI's single truth — the controller flips `isPlaying` only
 * after the engine actually started (the transport never lies).
 *
 * Judgment calls:
 *  - Metronome and loop default OFF (the mockup shows plain
 *    transport buttons; 05 pins no defaults).
 *  - The flags are SESSION preferences: they survive song swaps
 *    (unlike solo/mute, which reset with the song — those describe a
 *    song's mix; these describe the player).
 */

import { createStore } from 'zustand/vanilla';

export interface PlaybackUiState {
  readonly isPlaying: boolean;
  readonly metronomeEnabled: boolean;
  readonly loopEnabled: boolean;

  /** The controller owns transport truth: setPlaying is the engine's
   *  verdict (start succeeded / timeline ended), never a guess. */
  setPlaying(isPlaying: boolean): void;
  toggleMetronome(): void;
  toggleLoop(): void;
}

export function createPlaybackStore() {
  return createStore<PlaybackUiState>()((set) => ({
    isPlaying: false,
    metronomeEnabled: false,
    loopEnabled: false,

    setPlaying(isPlaying) {
      set({ isPlaying });
    },
    toggleMetronome() {
      set((s) => ({ metronomeEnabled: !s.metronomeEnabled }));
    },
    toggleLoop() {
      set((s) => ({ loopEnabled: !s.loopEnabled }));
    },
  }));
}

export const playbackStore = createPlaybackStore();

export type PlaybackStore = ReturnType<typeof createPlaybackStore>;
