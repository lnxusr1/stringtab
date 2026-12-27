/**
 * Playback controller (P4.1) — the orchestration seam between the
 * UI stores and the audio engine.
 *
 * Owns the transport ACTIONS (the UI calls these; the stores stay
 * dumb state) and the editor-store subscription that keeps a running
 * transport honest:
 *
 *  - document edit / S-M flip while playing → RESYNC keeping the
 *    music position (the scheduler re-anchors mid-pass);
 *  - active-track switch while playing → RESYNC so subsequently
 *    scheduled voices carry the NEW loudness split for the NEW
 *    active track (timeline.ts ACTIVE_TRACK_GAIN_MULTIPLIER +
 *    INACTIVE_TRACK_DUCK_GAIN): the engine's resync silences the
 *    committed-but-unfired voices and re-schedules them, while
 *    voices ALREADY sounding keep their gain — the boost/duck is a
 *    per-voice decision baked at schedule time, never a live fader;
 *  - selection move while looping → re-anchor to the NEW loop region
 *    ("loop the current measure" FOLLOWS the selection; P5.1: the
 *    region is the MULTI-selection's measure span — the head note's
 *    measure through the tail's, since LoopBounds is measure-
 *    granular and onsets within measures are not expressible in it);
 *  - metronome toggle while playing → resync (the timeline's click
 *    events change with the flag);
 *  - loop toggle → NOTHING at toggle time (P5.3, owner report: "the
 *    loop button shouldn't reset the playing"): loop is a PURE
 *    ATTRIBUTE — the engine's scheduler evaluates the flag when
 *    playback reaches the end of the active region (the snapshot's
 *    readLoopEnabled getter), wrapping to the region start when ON.
 *    Toggling mid-play never restarts nor resyncs the run; the old
 *    "loop ON restarts the region" resync is deleted.
 *  - song swap while playing (songId change — every switch route
 *    funnels through hydrateSong) → STOP, NOT resync: the outgoing
 *    song's playhead has no meaning against the incoming document,
 *    so the transport resets to the beginning instead of carrying
 *    its clock position into the new song (the reset-semantics
 *    judgment call is recorded in the subscription below).
 *
 * Transport start position (P4 follow-up; owner: "shouldn't we be
 * able to start playing for a selected position as well?"): play
 * begins at the SELECTED note's onset (a rest → the measure's start;
 * no selection → 0), clamped to the loop region when the loop is
 * armed — startPosition.ts owns the rules. P5.1: with a MULTI-
 * selection active the start consults the selection's HEAD (the
 * primary-selection rule — the first key in canonical order), so
 * start and the region's start address the same note. The selection
 * is consulted at start() TIME ONLY: a selection move mid-play never
 * re-anchors the running transport (the subscription below keeps the
 * playhead; the loop re-anchor is the REGION's contract, not the
 * transport start), and stop → play re-reads the selection fresh.
 *
 * Autoplay policy: `start()` (engine) runs synchronously inside
 * togglePlayPause — which the UI invokes from a click/keydown, i.e. a
 * user gesture. The AudioContext is therefore only ever created or
 * resumed on a gesture (mini-spec hard requirement).
 *
 * Failure posture: an engine start failure (no WebAudio) leaves the
 * transport STOPPED and records the message in `getStartError()` —
 * the store never claims a playback that never began. An ASYNC start
 * failure takes the same channel (P4 review #3): a rejected context
 * resume() reaches `onStartError`, the engine stops the run, and the
 * store flips back to stopped — it never claims playing against a
 * suspended clock.
 *
 * Lifecycle (P4 review #2): the controller owns its engine, the
 * engine owns its AudioContext, and dispose() closes the context —
 * per-mount ownership with close-on-dispose keeps live contexts from
 * accumulating across library↔editor navigation (Chrome caps them
 * per page; see the singleton note below for the rejected
 * alternatives).
 */

import { editorStore, type EditorState } from '../state/editorStore';
import { playbackStore, type PlaybackStore } from '../state/playbackStore';
import type { NoteKey } from '../edit/selection';
import {
  createPlaybackEngine,
  type EngineStartInput,
  type PlaybackEngine,
} from './engine';
import { resolveTransportStartSec } from './startPosition';
import { resolveLoopBounds } from './timeline';
import type { LoopBounds } from './types';

/** The editor-store slice the controller watches (reference
 *  equality is the change signal — zustand keeps untouched slices
 *  identical across updates). */
interface RelevantSlice {
  /** The song IDENTITY: a change here is a SONG SWAP, not an edit —
   *  the subscription stops the transport instead of resyncing (the
   *  posture is documented at the subscription). Rides the same
   *  diff so one detection point covers every switch route. */
  readonly songId: EditorState['songId'];
  readonly document: EditorState['document'];
  readonly soloTrackIds: EditorState['soloTrackIds'];
  readonly mutedTrackIds: EditorState['mutedTrackIds'];
  readonly selection: EditorState['selection'];
  /** P5.1: the full multi-selection key set — the loop region rides
   *  the SET's measure span, not just the primary's measure (a
   *  ctrl+click extension INSIDE the looped span must not re-anchor
   *  the region, and one ACROSS measures must). */
  readonly selectionKeys: EditorState['selectionKeys'];
  /** The ACTIVE track (P4 follow-up): the boost/duck target must
   *  track the selection, so a mid-play track switch resyncs the
   *  engine (the slice rides along so the resync never disagrees
   *  with the selection it re-anchors the loop against). */
  readonly selectedTrackId: EditorState['selectedTrackId'];
}

export interface PlaybackEditorSource {
  getState(): EditorState;
  subscribe(
    listener: (state: EditorState, previous: EditorState) => void,
  ): () => void;
}

export interface PlaybackControllerDeps {
  readonly store?: PlaybackStore;
  readonly editor?: PlaybackEditorSource;
  readonly engine?: PlaybackEngine;
}

export interface PlaybackController {
  /** Space/▶ semantics: play when stopped, stop when playing. */
  togglePlayPause(): void;
  stop(): void;
  toggleMetronome(): void;
  toggleLoop(): void;
  /** The last start failure's message (null = none); the transport
   *  stays honestly stopped when start fails (sync throw OR async
   *  resume rejection). */
  getStartError(): string | null;
  /** The playhead's timeline position (seconds) RIGHT NOW, read
   *  straight from the engine's clock — null when the transport is
   *  stopped (P4.2: the score-canvas playhead overlay reads this per
   *  animation frame; the clock is the truth, so a start failure or
   *  a timeline end reports null the same frame it happens). */
  getPlayheadSec(): number | null;
  /** Detach the editor subscription, stop the transport AND release
   *  the engine's audio context (the context must not outlive the
   *  route that owns it — P4 review #2). */
  dispose(): void;
}

function relevantSliceOf(state: EditorState): RelevantSlice {
  return {
    songId: state.songId,
    document: state.document,
    soloTrackIds: state.soloTrackIds,
    mutedTrackIds: state.mutedTrackIds,
    selection: state.selection,
    selectionKeys: state.selectionKeys,
    selectedTrackId: state.selectedTrackId,
  };
}

function maxMeasureCount(document: EditorState['document']): number {
  return document.tracks.reduce(
    (max, track) => Math.max(max, track.measures.length),
    0,
  );
}

function loopBoundsKey(
  bounds: {
    startMeasure: number;
    endMeasure: number;
  } | null,
): string {
  return bounds === null ? '' : `${bounds.startMeasure}:${bounds.endMeasure}`;
}

/**
 * The loop region for the CURRENT selection state (P5.1 extension).
 *
 * The loop lane's single-note path (timeline.ts resolveLoopBounds —
 * untouched, NoteSelection-typed) stays the no-selection and
 * single-key fallback; the MULTI-selection extends it: the region is
 * the selection's measure span — head note's measure through tail
 * note's. LoopBounds is measure-granular and the scheduler converts
 * measures to seconds, so onsets WITHIN measures are not expressible
 * in the region (recorded judgment call — the span's granularity is
 * the region's). A single-note selection degenerates to that note's
 * measure — the unchanged single-note region.
 */
function loopBoundsForSelection(
  selectionKeys: readonly NoteKey[],
  document: EditorState['document'],
): LoopBounds | null {
  const measureCount = maxMeasureCount(document);
  if (measureCount <= 0) {
    return null;
  }
  if (selectionKeys.length === 0) {
    // No selection → the whole song (the DAW-default region) — the
    // unchanged no-selection path. (selectionKeys empty implies the
    // legacy selection field is null — the store derives one from
    // the other.)
    return resolveLoopBounds(null, measureCount);
  }
  const measures = selectionKeys.map((key) =>
    Math.min(Math.max(key.measureIndex, 0), measureCount - 1),
  );
  return {
    startMeasure: Math.min(...measures),
    endMeasure: Math.max(...measures),
  };
}

export function createPlaybackController(
  deps: PlaybackControllerDeps = {},
): PlaybackController {
  const store = deps.store ?? playbackStore;
  const editor = deps.editor ?? editorStore;
  let startError: string | null = null;

  /** The start-failure channel (P4 review #3): a synchronous start
   *  throw AND an async resume rejection land here — the transport
   *  stays honestly stopped and the message is recorded. */
  function recordStartFailure(message: string): void {
    startError = message;
    store.getState().setPlaying(false);
  }

  const engine =
    deps.engine ??
    createPlaybackEngine({
      onTimelineEnd: () => {
        store.getState().setPlaying(false);
      },
      onStartError: recordStartFailure,
    });

  function snapshot(): EngineStartInput {
    const state = editor.getState();
    const ui = store.getState();
    return {
      document: state.document,
      metronomeEnabled: ui.metronomeEnabled,
      loopEnabled: ui.loopEnabled,
      // P5.3: the LIVE flag getter rides the snapshot — the engine's
      // scheduler evaluates it at the pass end (the pure-attribute
      // contract), never at toggle time.
      readLoopEnabled: () => store.getState().loopEnabled,
      loopBounds: loopBoundsForSelection(state.selectionKeys, state.document),
      soloTrackIds: state.soloTrackIds,
      mutedTrackIds: state.mutedTrackIds,
      activeTrackId: state.selectedTrackId,
    };
  }

  function start(): void {
    try {
      // The start position is consulted HERE ONLY (P4 follow-up):
      // the engine input's loopBounds ride along so the clamp never
      // disagrees with the region the engine actually loops.
      const state = editor.getState();
      const base = snapshot();
      engine.start({
        ...base,
        startAtSec: resolveTransportStartSec({
          document: state.document,
          selection: state.selection,
          selectedTrackId: state.selectedTrackId,
          loopBounds: base.loopBounds,
          loopEnabled: base.loopEnabled,
        }),
      });
      startError = null;
      store.getState().setPlaying(true);
    } catch (error) {
      recordStartFailure(
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  function stop(): void {
    engine.stop();
    store.getState().setPlaying(false);
  }

  // Judgment call (review nit, recorded): re-opening the CURRENTLY
  // PLAYING song (same songId — e.g. a restore landing on the same id)
  // is NOT a swap: it rides the resync path and playback continues
  // against the re-parsed document. An edit, not a switch.
  let lastRelevant = relevantSliceOf(editor.getState());
  const unsubscribeEditor = editor.subscribe((state) => {
    const previous = lastRelevant;
    lastRelevant = relevantSliceOf(state);
    if (!store.getState().isPlaying) {
      // Not playing: the fresh baseline above is all we need (a start
      // after edits must not resync against a stale one). A songId
      // change while STOPPED lands here too — no run exists, so
      // there is nothing to stop (no spurious stop/error).
      return;
    }
    if (state.songId !== previous.songId) {
      // SONG SWAP, not an edit (owner contract: switching songs
      // STOPS playback and resets everything). Every UI switch
      // route — the header's recent-song dropdown, the library's
      // open button, the create-song swap — funnels through
      // hydrateSong, so this one detection point covers them all.
      // The judgment: the outgoing song's playhead has NO meaning
      // against the incoming document — resyncing would carry the
      // clock position into a song that never saw it ("it just keeps
      // playing from the same measure in the new song"). So STOP
      // instead: engine.stop() drops the scheduler (the playhead
      // reads null with it) and the store reports stopped (the
      // overlay unmounts with the gate). RESET SEMANTICS: the
      // transport stops and the position resets to the beginning;
      // the metronome/loop TOGGLES live in the playback store — user
      // settings that SURVIVE the swap (loop bounds are
      // selection-derived and re-anchor on the new song's selection
      // as they always have — hydrateSong clears the selection);
      // the next play starts per the existing rules (no selection →
      // bar 1; selection → that note).
      stop();
      return;
    }
    const documentChanged = state.document !== previous.document;
    const mixChanged =
      state.soloTrackIds !== previous.soloTrackIds ||
      state.mutedTrackIds !== previous.mutedTrackIds;
    const selectionChanged = state.selection !== previous.selection;
    const activeTrackChanged =
      state.selectedTrackId !== previous.selectedTrackId;
    if (
      !documentChanged &&
      !mixChanged &&
      !selectionChanged &&
      !activeTrackChanged
    ) {
      return;
    }

    // Loop re-anchor when the REGION moved (the selection crossed a
    // measure boundary, or a structural edit reshaped the song);
    // otherwise keep the music position. An active-track switch rides
    // the same resync (the boost target changed): its selection flip
    // (selectTrack clears the selection) may move the region too —
    // the loop contract above owns that decision.
    const previousBounds = loopBoundsForSelection(
      previous.selectionKeys,
      previous.document,
    );
    const nextBounds = loopBoundsForSelection(
      state.selectionKeys,
      state.document,
    );
    const boundsChanged =
      loopBoundsKey(previousBounds) !== loopBoundsKey(nextBounds);
    const restartLoop = store.getState().loopEnabled && boundsChanged;
    engine.resync(snapshot(), restartLoop);
  });

  return {
    togglePlayPause() {
      if (store.getState().isPlaying) {
        stop();
      } else {
        start();
      }
    },
    stop,
    toggleMetronome() {
      store.getState().toggleMetronome();
      if (store.getState().isPlaying) {
        engine.resync(snapshot(), false);
      }
    },
    toggleLoop() {
      // P5.3: loop is a PURE ATTRIBUTE — the toggle flips the store's
      // flag and NOTHING else. No resync, no restart: the running
      // scheduler evaluates the flag at the pass end (the snapshot's
      // readLoopEnabled getter), so a mid-play toggle changes nothing
      // audible until the region end is reached. The old contract
      // RESYNCED on toggle ("loop ON restarts the region") — the
      // owner rejected it: the loop button must not reset the
      // playing.
      store.getState().toggleLoop();
    },
    getStartError() {
      return startError;
    },
    getPlayheadSec() {
      // The engine owns the run: its scheduler reports the clock
      // position, or null when nothing runs (stopped, start failed,
      // timeline ended). No store round-trip per frame — the overlay
      // gates mounting on the store, but the TICK follows the engine.
      return engine.playheadSec();
    },
    dispose() {
      unsubscribeEditor();
      stop();
      // P4 review #2: hand the audio context back — the controller
      // owns the engine, the engine owns the context, and the editor
      // route unmounts often (library↔editor navigation).
      engine.dispose();
    },
  };
}

/** Lazily-created singleton (the editor route owns its lifecycle —
 *  EditorShell creates it on mount, disposes it on unmount; nothing
 *  touches WebAudio before a gesture either way).
 *
 *  P4 review #2 judgment call — PER-MOUNT ownership with
 *  close-on-dispose, NOT a refcounted singleton and NOT a
 *  module-scope engine: every mount composes its own controller →
 *  engine → AudioContext, and dispose() CLOSES the context, so live
 *  contexts never accumulate across navigation (Chrome caps them per
 *  page). A module-scope engine was rejected because it would outlive
 *  the stores it was composed against (the default engine binds the
 *  singleton playbackStore — an injected-store controller would
 *  inherit the wrong binding) and would keep one context open for the
 *  whole page lifetime for nothing. Per-mount ownership keeps every
 *  resource's lifetime equal to its owner's. */
let singleton: PlaybackController | null = null;

export function ensurePlaybackController(): PlaybackController {
  singleton ??= createPlaybackController();
  return singleton;
}

export function disposePlaybackController(): void {
  singleton?.dispose();
  singleton = null;
}
