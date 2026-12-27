/**
 * Controller pins (P4.1) — the orchestration seam: transport actions,
 * the gesture-gated start, and the editor-store subscription that
 * keeps a running transport honest (document edits / S-M flips /
 * selection moves → resync, with the loop re-anchor rules).
 *
 * The engine is a recorder fake (no WebAudio in node — by design);
 * the editor + playback stores are the REAL vanilla stores (the
 * subscription semantics under test are zustand's reference-equality
 * change signals, so faking them would fake the thing being pinned).
 */

import { afterEach, describe, expect, it } from 'vitest';
import { editorStore } from '../state/editorStore';
import { createPlaybackStore } from '../state/playbackStore';
import {
  createPlaybackController,
  type PlaybackController,
} from './controller';
import type { EngineStartInput, PlaybackEngine } from './engine';
import { buildFixtureDocument } from './testFixtures';
import type {
  PlaybackAudioBufferLike,
  PlaybackAudioBufferSourceLike,
  PlaybackAudioContextLike,
  PlaybackGainLike,
  PlaybackWaveShaperLike,
} from './types';

interface FakeEngineCalls {
  readonly starts: EngineStartInput[];
  stops: number;
  /** P4 review #2: dispose() must release the engine's context. */
  disposes: number;
  readonly resyncs: Array<{ input: EngineStartInput; restartLoop: boolean }>;
}

function createFakeEngine(): {
  readonly calls: FakeEngineCalls;
  readonly engine: PlaybackEngine;
  failNextStart(message: string): void;
  /** P4.2: the fake scheduler's clock position (what a real run
   *  would report through the audio clock). */
  setPlayheadSec(value: number): void;
} {
  const calls: FakeEngineCalls = {
    starts: [],
    stops: 0,
    disposes: 0,
    resyncs: [],
  };
  let failWith: string | null = null;
  let running = false;
  let playheadSecValue = 0;
  const engine: PlaybackEngine = {
    start(input) {
      if (failWith !== null) {
        const message = failWith;
        failWith = null;
        throw new Error(message);
      }
      calls.starts.push(input);
      running = true;
    },
    stop() {
      calls.stops += 1;
      running = false;
    },
    resync(input, restartLoop) {
      calls.resyncs.push({ input, restartLoop });
    },
    dispose() {
      calls.disposes += 1;
      running = false;
    },
    isRunning() {
      return running;
    },
    playheadSec() {
      // The real engine reports null with no run active (P4.2) —
      // the fake mirrors that contract, not just the happy path.
      return running ? playheadSecValue : null;
    },
  };
  return {
    calls,
    engine,
    failNextStart: (message) => {
      failWith = message;
    },
    setPlayheadSec: (value) => {
      playheadSecValue = value;
    },
  };
}

/** Fresh fixture song + fresh playback store per test (the editor
 *  store is the app singleton — hydrate resets its document/state). */
function setup(): {
  readonly controller: PlaybackController;
  readonly calls: FakeEngineCalls;
  readonly fake: ReturnType<typeof createFakeEngine>;
  readonly store: ReturnType<typeof createPlaybackStore>;
} {
  const fake = createFakeEngine();
  const store = createPlaybackStore();
  editorStore.getState().hydrateSong({
    id: 'playback-test-song',
    title: 'Playback Test',
    document: buildFixtureDocument(),
  });
  editorStore.getState().selectNote(null);
  const controller = createPlaybackController({
    store,
    engine: fake.engine,
  });
  created.push(controller);
  return { controller, calls: fake.calls, fake, store };
}

/** Controllers created by setup(): afterEach disposes them so no test
 *  leaks its editor-store subscription into the next one (review nit —
 *  the classic leaked-tenant setup). */
const created: PlaybackController[] = [];

afterEach(() => {
  while (created.length > 0) {
    created.pop()?.dispose();
  }
});

describe('createPlaybackController — transport actions', () => {
  it('starts the engine and flips isPlaying only on success', () => {
    // GIVEN a stopped transport:
    const { controller, calls, store } = setup();

    // WHEN play is toggled,
    controller.togglePlayPause();

    // THEN the engine started with a snapshot of the editor state
    // (whole-song loop bounds — no selection) and the store says
    // playing:
    expect(calls.starts).toHaveLength(1);
    expect(calls.starts[0].document).toBe(editorStore.getState().document);
    expect(calls.starts[0].loopBounds).toEqual({
      startMeasure: 0,
      endMeasure: 3,
    });
    expect(calls.starts[0].metronomeEnabled).toBe(false);
    expect(store.getState().isPlaying).toBe(true);

    // WHEN play is toggled again,
    controller.togglePlayPause();

    // THEN the engine stopped and the store says stopped:
    expect(calls.stops).toBe(1);
    expect(store.getState().isPlaying).toBe(false);
  });

  it('keeps the transport STOPPED when the engine cannot start (no WebAudio)', () => {
    // GIVEN an engine that fails to start:
    const { controller, calls, fake, store } = setup();
    fake.failNextStart('no WebAudio here');

    // WHEN play is toggled,
    controller.togglePlayPause();

    // THEN the store never claims playback and the failure is
    // recorded for an honest surface:
    expect(store.getState().isPlaying).toBe(false);
    expect(calls.starts).toHaveLength(0);
    expect(controller.getStartError()).toBe('no WebAudio here');
  });

  it('stop() while stopped is a harmless no-op', () => {
    // GIVEN a stopped transport:
    const { controller, calls, store } = setup();

    // WHEN stop is pressed,
    controller.stop();

    // THEN the engine was asked to stop anyway (idempotent) and the
    // store stays stopped:
    expect(calls.stops).toBe(1);
    expect(store.getState().isPlaying).toBe(false);
  });
});

describe('createPlaybackController — metronome + loop toggles', () => {
  it('flips the flags; resyncs only while playing', () => {
    // GIVEN a stopped transport:
    const { controller, calls, store } = setup();

    // WHEN the metronome toggles while stopped,
    controller.toggleMetronome();

    // THEN the flag flips but the engine is untouched:
    expect(store.getState().metronomeEnabled).toBe(true);
    expect(calls.resyncs).toHaveLength(0);

    // WHEN play starts (the snapshot carries the metronome),
    controller.togglePlayPause();
    expect(calls.starts).toHaveLength(1);
    expect(calls.starts[0].metronomeEnabled).toBe(true);

    // WHEN the metronome toggles while playing,
    controller.toggleMetronome();

    // THEN the flag flips back and the engine resynced with the NEW
    // flag state, keeping the playhead (restartLoop false):
    expect(store.getState().metronomeEnabled).toBe(false);
    expect(calls.resyncs).toHaveLength(1);
    expect(calls.resyncs[0].input.metronomeEnabled).toBe(false);
    expect(calls.resyncs[0].restartLoop).toBe(false);
  });

  it('loop toggle is a PURE ATTRIBUTE: no resync, no restart mid-play (P5.3)', () => {
    // GIVEN a playing transport:
    const { controller, calls, store } = setup();
    controller.togglePlayPause();

    // WHEN the loop toggles ON while playing,
    controller.toggleLoop();

    // THEN the flag flipped but the engine heard NOTHING — no
    // resync, no restart (the old "loop ON restarts the region"
    // contract is dead; the scheduler evaluates the flag at the
    // pass end instead — owner: "the loop button shouldn't reset
    // the playing"):
    expect(store.getState().loopEnabled).toBe(true);
    expect(calls.resyncs).toHaveLength(0);

    // WHEN the loop toggles OFF while playing,
    controller.toggleLoop();

    // THEN the engine still heard nothing:
    expect(store.getState().loopEnabled).toBe(false);
    expect(calls.resyncs).toHaveLength(0);

    // AND the start snapshot carries the LIVE flag getter (the
    // pure-attribute channel): it reads the store NOW, not the
    // flag's value at snapshot time:
    expect(calls.starts).toHaveLength(1);
    expect(typeof calls.starts[0].readLoopEnabled).toBe('function');
    expect(calls.starts[0].readLoopEnabled!()).toBe(false);

    // WHEN the loop flips ON and the transport restarts,
    controller.toggleLoop(); // ON
    controller.togglePlayPause(); // stop
    controller.togglePlayPause(); // start

    // THEN the NEW start snapshot carries the flag itself (the pass
    // region decision — armed at creation → region pass):
    expect(calls.starts).toHaveLength(2);
    expect(calls.starts[1].loopEnabled).toBe(true);
  });

  it('loop bounds follow the selection at start', () => {
    // GIVEN a selection in measure 2:
    const { controller, calls, store } = setup();
    editorStore.getState().selectNote({ measureIndex: 2, noteIndex: 0 });

    // WHEN play starts,
    controller.togglePlayPause();

    // THEN the snapshot's loop bounds are that measure (the
    // mini-spec's "current measure"):
    expect(calls.starts[0].loopBounds).toEqual({
      startMeasure: 2,
      endMeasure: 2,
    });
    expect(store.getState().isPlaying).toBe(true);
  });

  it('loop bounds span the MULTI-selection measure range (P5.1)', () => {
    // GIVEN a selection that starts in measure 0 and, via a
    // ctrl+click extension, reaches measure 2:
    const { controller, calls } = setup();
    editorStore.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    editorStore
      .getState()
      .toggleNoteSelection({ measureIndex: 2, noteIndex: 0 });

    // WHEN play starts,
    controller.togglePlayPause();

    // THEN the region is the selection's measure SPAN (head note's
    // measure through tail note's) — not just the primary's single
    // measure (the P5.1 multi-selection extension).
    expect(calls.starts[0].loopBounds).toEqual({
      startMeasure: 0,
      endMeasure: 2,
    });
  });

  it('a single-note selection still maps to its one measure (no regression)', () => {
    // GIVEN the SAME single note as the multi test's head:
    const { controller, calls } = setup();
    editorStore.getState().selectNote({ measureIndex: 0, noteIndex: 0 });

    // WHEN play starts,
    controller.togglePlayPause();

    // THEN the region is unchanged (one measure) — the multi-path
    // degenerates to the legacy single-note bounds for one key.
    expect(calls.starts[0].loopBounds).toEqual({
      startMeasure: 0,
      endMeasure: 0,
    });
  });
});

describe('createPlaybackController — the transport start position (P4 follow-up)', () => {
  it("starts at the selected note's onset when a note is selected", () => {
    // GIVEN a selection on m2's quarter (onset 4 slots = 0.5 s into
    // the measure; the measure starts at 4 s → expected 4.5 s):
    const { controller, calls } = setup();
    editorStore.getState().selectNote({ measureIndex: 2, noteIndex: 2 });

    // WHEN play is toggled,
    controller.togglePlayPause();

    // THEN the engine's start snapshot anchors the pass at the
    // selection's onset seconds:
    expect(calls.starts).toHaveLength(1);
    expect(calls.starts[0].startAtSec).toBeCloseTo(4.5, 10);
  });

  it('starts at the MULTI-selection HEAD, not the last-added note (P5.1)', () => {
    // GIVEN a selection clicked m2n2 FIRST (onset 4 = 4.5 s) and
    // extended with m0n1 (onset 4 slots of measure 0 = 0.5 s):
    const { controller, calls } = setup();
    editorStore.getState().selectNote({ measureIndex: 2, noteIndex: 2 });
    editorStore
      .getState()
      .toggleNoteSelection({ measureIndex: 0, noteIndex: 1 });

    // WHEN play is toggled,
    controller.togglePlayPause();

    // THEN the transport begins at the selection's HEAD (m0n1 —
    // canonical order, 0.5 s), NOT the last-added note (4.5 s): the
    // head rule keeps start and the loop region's start in agreement.
    expect(calls.starts[0].startAtSec).toBeCloseTo(0.5, 10);
  });

  it("starts at 0 when nothing is selected (today's behavior)", () => {
    // GIVEN a stopped transport with no selection:
    const { controller, calls } = setup();

    // WHEN play is toggled,
    controller.togglePlayPause();

    // THEN the pass anchors at the transport start (0):
    expect(calls.starts[0].startAtSec).toBe(0);
  });

  it("a rest selection falls back to the measure's start", () => {
    // GIVEN a selection on m3's rest (the measure starts at 6 s):
    const { controller, calls } = setup();
    editorStore.getState().selectNote({ measureIndex: 3, noteIndex: 0 });

    // WHEN play is toggled,
    controller.togglePlayPause();

    // THEN the transport starts at the measure's beginning (the
    // documented rest rule — not 0, not the rest's onset slot):
    expect(calls.starts[0].startAtSec).toBeCloseTo(6, 10);
  });

  it('loop ON keeps the selection start inside the region', () => {
    // GIVEN loop ON with a selection in measure 2 (the region is
    // [4, 6) s and the onset start 4.5 s is inside it):
    const { controller, calls } = setup();
    editorStore.getState().selectNote({ measureIndex: 2, noteIndex: 2 });
    controller.toggleLoop();

    // WHEN play is toggled,
    controller.togglePlayPause();

    // THEN the start is the selection (the region bounds it, it does
    // not override it from inside):
    expect(calls.starts[0].startAtSec).toBeCloseTo(4.5, 10);
  });

  it('a selection move mid-play never re-anchors the start; the next play re-reads it', () => {
    // GIVEN a playing transport started from m2's quarter (4.5 s):
    const { controller, calls } = setup();
    editorStore.getState().selectNote({ measureIndex: 2, noteIndex: 2 });
    controller.togglePlayPause();
    expect(calls.starts[0].startAtSec).toBeCloseTo(4.5, 10);

    // WHEN the selection moves mid-play (m1's quarter = 2.5 s),
    editorStore.getState().selectNote({ measureIndex: 1, noteIndex: 2 });

    // THEN the running transport was NOT re-anchored on the start
    // position: no second engine start, and the resync keeps the
    // playhead (the selection is consulted at start time ONLY —
    // rule 4; the loop re-anchor is the region's contract, not the
    // transport start).
    expect(calls.starts).toHaveLength(1);
    expect(calls.resyncs).toHaveLength(1);
    expect(calls.resyncs[0].restartLoop).toBe(false);

    // WHEN the transport stops and play is pressed again,
    controller.togglePlayPause();
    controller.togglePlayPause();

    // THEN the new start re-reads the CURRENT selection (m1's
    // quarter → 2.5 s — not the old 4.5 s anchor, not 0): stop →
    // play returns the transport to its (freshly resolved) start
    // point (rule 5).
    expect(calls.starts).toHaveLength(2);
    expect(calls.starts[1].startAtSec).toBeCloseTo(2.5, 10);
  });
});

describe('createPlaybackController — the editor subscription keeps a running transport honest', () => {
  it('resyncs (keeping the playhead) on document edits', () => {
    // GIVEN a playing transport:
    const { controller, calls } = setup();
    controller.togglePlayPause();

    // WHEN the tempo is edited mid-play,
    editorStore.getState().setTempoBpm(130);

    // THEN the engine resynced once, without a loop restart:
    expect(calls.resyncs).toHaveLength(1);
    expect(calls.resyncs[0].restartLoop).toBe(false);
    expect(calls.resyncs[0].input.document.tempo[0].bpm).toBe(130);
  });

  it('resyncs on S/M flips (the sidebar mix feeds the engine)', () => {
    // GIVEN a playing transport:
    const { controller, calls } = setup();
    controller.togglePlayPause();
    const trackId = editorStore.getState().document.tracks[0].id;

    // WHEN a track is muted mid-play,
    editorStore.getState().toggleMute(trackId);

    // THEN the engine resynced with the muted set in the snapshot:
    expect(calls.resyncs).toHaveLength(1);
    expect(calls.resyncs[0].input.mutedTrackIds.has(trackId)).toBe(true);
  });

  it('ignores edits that cannot touch the mix (zoom)', () => {
    // GIVEN a playing transport:
    const { controller, calls } = setup();
    controller.togglePlayPause();

    // WHEN the zoom changes mid-play,
    editorStore.getState().zoomIn();

    // THEN the engine was NOT resynced (the relevant slice is
    // untouched):
    expect(calls.resyncs).toHaveLength(0);
  });

  it('re-anchors the loop when the selection crosses a measure', () => {
    // GIVEN a playing transport with the loop ON over measure 0:
    const { controller, calls, store } = setup();
    editorStore.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    controller.toggleLoop();
    controller.togglePlayPause();
    expect(store.getState().loopEnabled).toBe(true);

    // WHEN the selection moves to measure 2 mid-loop,
    editorStore.getState().selectNote({ measureIndex: 2, noteIndex: 0 });

    // THEN the engine resynced WITH a loop restart (the new region
    // is the contract — "loop the current measure" follows the
    // selection):
    expect(calls.resyncs).toHaveLength(1);
    expect(calls.resyncs[0].restartLoop).toBe(true);
    expect(calls.resyncs[0].input.loopBounds).toEqual({
      startMeasure: 2,
      endMeasure: 2,
    });
  });

  it('keeps the playhead when the selection stays inside the looped measure', () => {
    // GIVEN a playing transport looping measure 0:
    const { controller, calls } = setup();
    editorStore.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    controller.toggleLoop();
    controller.togglePlayPause();

    // WHEN the selection moves WITHIN measure 0 (note 0 → note 1),
    editorStore.getState().selectNote({ measureIndex: 0, noteIndex: 1 });

    // THEN the resync keeps the music position (the region did not
    // move):
    expect(calls.resyncs).toHaveLength(1);
    expect(calls.resyncs[0].restartLoop).toBe(false);
  });

  it('re-anchors the loop when a MULTI-selection crosses measures (P5.1)', () => {
    // GIVEN a playing transport looping measure 0:
    const { controller, calls, store } = setup();
    editorStore.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    controller.toggleLoop();
    controller.togglePlayPause();
    expect(store.getState().loopEnabled).toBe(true);

    // WHEN a ctrl+click extension reaches into measure 2 mid-loop,
    editorStore
      .getState()
      .toggleNoteSelection({ measureIndex: 2, noteIndex: 0 });

    // THEN the engine resynced WITH a loop restart (the region grew
    // to the selection's measure span — "loop the selection" follows
    // the multi-selection):
    expect(calls.resyncs).toHaveLength(1);
    expect(calls.resyncs[0].restartLoop).toBe(true);
    expect(calls.resyncs[0].input.loopBounds).toEqual({
      startMeasure: 0,
      endMeasure: 2,
    });
  });

  it('keeps the playhead when a MULTI-selection stays inside the span (P5.1)', () => {
    // GIVEN a playing transport looping measures 0-2 (a multi-span):
    const { controller, calls } = setup();
    editorStore.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    editorStore
      .getState()
      .toggleNoteSelection({ measureIndex: 2, noteIndex: 0 });
    controller.toggleLoop();
    controller.togglePlayPause();

    // WHEN another note INSIDE the span (measure 1) is toggled in,
    editorStore
      .getState()
      .toggleNoteSelection({ measureIndex: 1, noteIndex: 0 });

    // THEN the region did not move (still 0-2) — the resync keeps
    // the music position (no loop restart).
    expect(calls.resyncs).toHaveLength(1);
    expect(calls.resyncs[0].restartLoop).toBe(false);
  });

  it('does not resync a stopped transport (the baseline stays fresh)', () => {
    // GIVEN a stopped transport:
    const { controller, calls } = setup();

    // WHEN edits happen,
    editorStore.getState().setTempoBpm(130);
    editorStore.getState().toggleSidebar();

    // THEN the engine hears nothing; and WHEN play starts afterwards,
    controller.togglePlayPause();

    // THEN the snapshot carries the CURRENT document (the baseline
    // never went stale):
    expect(calls.resyncs).toHaveLength(0);
    expect(calls.starts).toHaveLength(1);
    expect(calls.starts[0].document.tempo[0].bpm).toBe(130);
  });

  it('dispose() stops the engine, releases its context and detaches the subscription', () => {
    // GIVEN a playing transport:
    const { controller, calls } = setup();
    controller.togglePlayPause();

    // WHEN the controller is disposed (the editor route unmounts),
    controller.dispose();

    // THEN the engine stopped AND released its audio context (P4
    // review #2 — the context must not outlive the mount) and later
    // edits resync nothing:
    expect(calls.stops).toBe(1);
    expect(calls.disposes).toBe(1);
    editorStore.getState().setTempoBpm(150);
    expect(calls.resyncs).toHaveLength(0);
  });
});

describe('createPlaybackController — the song-swap posture', () => {
  it('a songId flip while playing STOPS the transport instead of resyncing', () => {
    // GIVEN a playing transport mid-pass (the fake clock sits at
    // 3.25 s — a real position the swap must NOT carry):
    const { controller, calls, store, fake } = setup();
    fake.setPlayheadSec(3.25);
    controller.togglePlayPause();
    expect(store.getState().isPlaying).toBe(true);
    expect(controller.getPlayheadSec()).toBe(3.25);

    // WHEN the working song is swapped (the store's songId flips —
    // every UI switch route funnels through hydrateSong),
    editorStore.getState().hydrateSong({
      id: 'swap-target-song',
      title: 'Swap Target',
      document: buildFixtureDocument(),
    });

    // THEN the transport STOPPED instead of resyncing: the engine
    // was asked to stop exactly once, the playhead dropped to null
    // with the scheduler, the store reports stopped (the overlay
    // unmounts with the gate), and the NEW document was never
    // resynced against (the old playhead has no meaning in it):
    expect(calls.stops).toBe(1);
    expect(store.getState().isPlaying).toBe(false);
    expect(controller.getPlayheadSec()).toBeNull();
    expect(calls.resyncs).toHaveLength(0);
    // AND no restart happened — the next play is the user's call:
    expect(calls.starts).toHaveLength(1);
  });

  it('a songId flip while stopped fires no spurious stop or error', () => {
    // GIVEN a stopped transport:
    const { controller, calls, store } = setup();

    // WHEN the working song is swapped while stopped,
    editorStore.getState().hydrateSong({
      id: 'swap-target-song',
      title: 'Swap Target',
      document: buildFixtureDocument(),
    });

    // THEN nothing fired (no engine stop, no resync, no recorded
    // error — there was no run to stop):
    expect(calls.stops).toBe(0);
    expect(calls.resyncs).toHaveLength(0);
    expect(store.getState().isPlaying).toBe(false);
    expect(controller.getStartError()).toBeNull();

    // AND the next start plays the NEW song from its own state
    // (the baseline stayed fresh across the swap):
    controller.togglePlayPause();
    expect(calls.starts).toHaveLength(1);
    expect(calls.starts[0].document).toBe(editorStore.getState().document);
  });

  it('the metronome/loop toggles survive the swap (player settings)', () => {
    // GIVEN a playing transport with the loop armed:
    const { controller, calls, store } = setup();
    controller.toggleLoop();
    controller.togglePlayPause();
    expect(calls.resyncs).toHaveLength(0);

    // WHEN the working song is swapped,
    editorStore.getState().hydrateSong({
      id: 'swap-target-song',
      title: 'Swap Target',
      document: buildFixtureDocument(),
    });

    // THEN the transport stopped but the TOGGLES persisted — they
    // describe the player, not the song (loop bounds are
    // selection-derived and re-anchor at the next start):
    expect(store.getState().isPlaying).toBe(false);
    expect(store.getState().loopEnabled).toBe(true);
    expect(store.getState().metronomeEnabled).toBe(false);
  });
});

describe('createPlaybackController — the active-track boost wiring (P4 follow-up)', () => {
  it('the start snapshot carries the selected track as the active track', () => {
    // GIVEN a hydrated fixture (the store selects the FIRST track —
    // the guitar g1 — on hydrate):
    const { controller, calls } = setup();

    // WHEN play starts,
    controller.togglePlayPause();

    // THEN the engine's input names the selection's track as the
    // boost target (the editor's ACTIVE track):
    expect(calls.starts[0].activeTrackId).toBe('g1');
  });

  it('a track switch mid-play resyncs with the NEW active track', () => {
    // GIVEN a playing transport:
    const { controller, calls } = setup();
    controller.togglePlayPause();

    // WHEN the user switches the selected track mid-play,
    editorStore.getState().selectTrack('b1');

    // THEN the engine resynced (playhead kept — no loop armed) with
    // the NEW active track: subsequently scheduled voices carry its
    // boost, the running ones keep theirs (the engine's resync
    // contract):
    expect(calls.resyncs).toHaveLength(1);
    expect(calls.resyncs[0].input.activeTrackId).toBe('b1');
    expect(calls.resyncs[0].restartLoop).toBe(false);
  });

  it('a track switch while stopped defers the boost to the next start', () => {
    // GIVEN a stopped transport:
    const { controller, calls } = setup();

    // WHEN the selected track changes while stopped,
    editorStore.getState().selectTrack('b1');

    // THEN nothing resynced (there is no run to keep honest — the
    // subscription just refreshed its baseline):
    expect(calls.resyncs).toHaveLength(0);

    // WHEN play starts,
    controller.togglePlayPause();

    // THEN the start snapshot carries the CURRENT selection:
    expect(calls.starts[0].activeTrackId).toBe('b1');
  });
});

describe('createPlaybackController — the playhead time accessor (P4.2)', () => {
  it('getPlayheadSec() is null while the transport is stopped', () => {
    // GIVEN a transport that never started:
    const { controller } = setup();

    // WHEN the playhead position is read,
    // THEN the clock reports no position (the overlay hides — no
    // element is mounted while stopped anyway):
    expect(controller.getPlayheadSec()).toBeNull();
  });

  it('getPlayheadSec() reports the engine clock while playing', () => {
    // GIVEN a fake engine whose scheduler sits at 3.25 s:
    const { controller, fake } = setup();
    fake.setPlayheadSec(3.25);

    // WHEN play starts and the position is read,
    controller.togglePlayPause();

    // THEN the controller hands the engine's clock value straight
    // through (no store detour — the tick follows the clock):
    expect(controller.getPlayheadSec()).toBe(3.25);
  });

  it('getPlayheadSec() returns to null after stop', () => {
    // GIVEN a playing transport:
    const { controller } = setup();
    controller.togglePlayPause();
    expect(controller.getPlayheadSec()).not.toBeNull();

    // WHEN the transport stops,
    controller.stop();

    // THEN the clock reports no position again:
    expect(controller.getPlayheadSec()).toBeNull();
  });
});

describe('createPlaybackController — the default composition (no injection)', () => {
  /** The minimal audio-context fake for the resume-refusal pin (P4
   *  review #3): it refuses the un-suspend and otherwise behaves
   *  enough like WebAudio for the engine's start path. */
  class RefusingResumeAudioContext implements PlaybackAudioContextLike {
    readonly currentTime = 0;
    readonly sampleRate = 44100;
    state: 'closed' | 'running' | 'suspended' | 'interrupted' = 'suspended';
    readonly destination = {};
    resume(): Promise<void> {
      return Promise.reject(new Error('resume refused by the platform'));
    }
    close(): void {
      this.state = 'closed';
    }
    createBuffer(
      numberOfChannels: number,
      length: number,
      sampleRate: number,
    ): PlaybackAudioBufferLike {
      const data = new Float32Array(length);
      return {
        duration: length / sampleRate,
        length,
        sampleRate,
        numberOfChannels,
        getChannelData: () => data,
      };
    }
    createBufferSource(): PlaybackAudioBufferSourceLike {
      return {
        buffer: null,
        onended: null,
        connect: () => undefined,
        start: () => undefined,
        stop: () => undefined,
        disconnect: () => undefined,
      };
    }
    createGain(): PlaybackGainLike {
      return {
        gain: { value: 1 },
        connect: () => undefined,
        disconnect: () => undefined,
      };
    }
    createWaveShaper(): PlaybackWaveShaperLike {
      return {
        curve: null,
        oversample: 'none',
        connect: () => undefined,
        disconnect: () => undefined,
      };
    }
  }

  it('survives a node environment: start fails honestly, nothing throws', () => {
    // GIVEN a controller built with the DEFAULT engine (no WebAudio
    // in the node test environment):
    const store = createPlaybackStore();
    editorStore.getState().hydrateSong({
      id: 'default-engine-song',
      title: 'Default',
      document: buildFixtureDocument(),
    });
    const controller = createPlaybackController({ store });

    // WHEN play is toggled,
    controller.togglePlayPause();

    // THEN nothing throws, the transport stays stopped, and the
    // failure message is available (the platform gap is honest, not
    // silent):
    expect(store.getState().isPlaying).toBe(false);
    expect(controller.getStartError()).not.toBeNull();
    controller.dispose();
  });

  it('a rejected resume flips the transport back to stopped (startError channel)', async () => {
    // GIVEN the DEFAULT composition (the controller's OWN engine —
    // the failure-channel wiring is what's under test) with the
    // platform AudioContext swapped for one that refuses the
    // un-suspend (autoplay policy denied):
    const store = createPlaybackStore();
    editorStore.getState().hydrateSong({
      id: 'resume-refused-song',
      title: 'Resume Refused',
      document: buildFixtureDocument(),
    });
    const controller = createPlaybackController({ store });
    const audioContextGlobal = globalThis as unknown as {
      AudioContext: unknown;
    };
    const savedAudioContext = audioContextGlobal.AudioContext;
    audioContextGlobal.AudioContext = RefusingResumeAudioContext;
    try {
      // WHEN play is toggled, the gesture's start() succeeds
      // synchronously — the store claims playing:
      controller.togglePlayPause();
      expect(store.getState().isPlaying).toBe(true);

      // WHEN the resume rejection settles (async — a microtask),
      await Promise.resolve();

      // THEN the transport flips back to stopped and the failure
      // rides the startError channel (P4 review #3 — the store must
      // never claim playing against a suspended clock):
      expect(store.getState().isPlaying).toBe(false);
      expect(controller.getStartError()).toBe('resume refused by the platform');
    } finally {
      controller.dispose();
      audioContextGlobal.AudioContext = savedAudioContext;
    }
  });
});
