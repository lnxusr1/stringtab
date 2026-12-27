/**
 * Playback engine (P4.1) — the audio-side composition root.
 *
 * Wires the pure scheduler to a real (or injected) AudioContext:
 * renders Karplus-Strong voices + metronome clicks into AudioBuffers
 * (cached per pitch/duration — a repeated note never re-renders),
 * starts them at the scheduler's exact fire times, and tracks every
 * live source so `stop()` can silence the mix immediately.
 *
 * AUTOPLAY POLICY (mini-spec): the AudioContext is created and
 * resumed ONLY inside `start()` — which the controller calls
 * synchronously from a user gesture (transport click / Space). The
 * engine never touches the context at construction.
 *
 * CONTEXT LIFECYCLE (P4 review #2): the engine owns its context and
 * CLOSES it on dispose() — Chrome caps LIVE AudioContexts per page,
 * and the controller is disposed on every editor-route unmount, so a
 * context that outlives its mount would accumulate one per
 * library↔editor navigation. The singleton stays per-mount (no
 * module-scope engine: a shared engine would outlive the stores it
 * was composed against — see controller.ts).
 *
 * Failure posture: `start()` throws when the platform has no
 * WebAudio (or context/bus construction fails — a bus-construction
 * throw rolls the half-built context back instead of stranding the
 * engine, review round #3); the controller keeps the transport
 * STOPPED rather than pretending to play (the store is the UI's
 * truth — it never lies about state). A rejected resume() (the
 * platform denies the un-suspend) takes the SAME path asynchronously
 * (P4 review #3): the engine stops the run and reports through
 * `onStartError` — the store never claims playing against a
 * suspended clock.
 *
 * MASTER BUS + SOFT LIMITER (owner: the active-track boost "is still
 * not really louder than the other tracks"): every voice's gain node
 * connects to ONE master gain — a 0.85 (≈ −1.4 dB) HEADROOM RIDE per
 * run, NOT unity (the arithmetic lives in MASTER_BUS_GAIN) — that
 * feeds a tanh soft-clip WaveShaper (ceiling ~0.95 full-scale) →
 * destination: voices NEVER touch the destination directly. Without
 * the bus, a multi-track mix sums past full-scale AT the
 * destination, which hard-clips there and swallows the relative
 * loudness the boost creates; the limiter keeps the sum under a
 * musical ceiling instead.
 *
 * Curve truth (review round): the tanh curve is a SMOOTH KNEE
 * WITHIN [-1, 1] and a FLAT RAIL BEYOND — WebAudio clamps
 * out-of-range inputs to the ±ceiling endpoints, and that clamped
 * extension has a derivative discontinuity AT ±1. Inside the knee,
 * peaks saturate smoothly (the "musical saturation" half of the old
 * claim); past it, peaks flat-top — odd harmonics, real distortion
 * (the other half, recorded honestly in buildSoftClipCurve). The
 * normalization (÷ tanh(1)) lands the endpoints exactly at ±ceiling,
 * so the acknowledged 2.8 pre-limiter rail (× 0.85 = 2.38 > 1)
 * sticks at 0.95 instead of exploding. And the limiter does NOT
 * preserve the timeline's +4.86 dB pre-limit boost/duck bound at the
 * feature's operating levels — post-limit it compresses to ≈ +3.4 dB
 * (pinned in engine.test.ts). See buildSoftClipCurve.
 */

import type { TabDocument } from '../../core/model/types';
import {
  audibleTrackIds,
  buildTimeline,
  loopBoundsToSeconds,
  type TimelineOptions,
} from './timeline';
import { renderClickBuffer } from './metronome';
import { createScheduler, type PlaybackScheduler } from './scheduler';
import { midiToFrequency, renderPluckedString } from './synth';
import type {
  LoopBounds,
  PlaybackAudioBufferLike,
  PlaybackAudioContextLike,
  PlaybackEvent,
  PlaybackGainLike,
  PlaybackTimeline,
  PlaybackTimerFactory,
  PlaybackWaveShaperLike,
  ScheduledClickEvent,
  ScheduledNoteEvent,
} from './types';

/** Voices allowed to sound at once (judgment call: stress documents
 *  must not spawn unbounded source nodes; excess NOTES are dropped —
 *  clicks never are, the metronome is the reference). */
export const MAX_POLYPHONY = 48;

/** Master bus gain (per run): the summed mix rides through here
 *  before the soft limiter. 0.85 ≈ −1.4 dB (20·log10(0.85) ≈ −1.41)
 *  HEADROOM RIDE — deliberately NOT unity (review round #4, level
 *  truth): the typical active voice (0.82 dynamics × 1.4 boost =
 *  1.148) sits ABOVE full-scale pre-limiter, so at unity the tanh
 *  knee clamped it to the 0.95 rail (flat-topped lead = odd
 *  harmonics) while the ducked background (0.656) stayed clean in
 *  the knee, collapsing the post-limit separation to ≈ +2.43 dB.
 *  At 0.85: typical active 1.148 × 0.85 = 0.976 (inside the smooth
 *  knee → ≈ 0.937 post-limit), ducked 0.656 × 0.85 = 0.558 (clean
 *  → ≈ 0.631), post-limit separation ≈ +3.4 dB instead of +2.43.
 *  The acknowledged 2.8 pre-limiter rail still sticks at the 0.95
 *  endpoint downstream (2.8 × 0.85 = 2.38 > 1 → WebAudio endpoint
 *  clamp). The engine owns the level: every start() resets it. */
export const MASTER_BUS_GAIN = 0.85;

/** Soft limiter ceiling (full-scale linear): the tanh curve
 *  saturates at ±this value, so the destination never hears past
 *  ~0.95 — headroom that used to be spent on destination clipping. */
export const SOFT_CLIP_CEILING = 0.95;

/** Curve resolution (samples over input [-1, 1]): far past what a
 *  smooth knee needs, cheap to build once per context. */
export const SOFT_CLIP_CURVE_SAMPLES = 2048;

/**
 * Build the soft-clip transfer curve: out(x) = ceiling · tanh(x) /
 * tanh(1) over input [-1, 1].
 *
 * WHY tanh (the documented curve choice): it is monotonic and
 * odd-symmetric (a clipper, not a filter), and dividing by tanh(1)
 * pins the endpoints at ±ceiling: WebAudio clamps inputs beyond the
 * curve's range to its endpoints, so the acknowledged 2.8
 * pre-limiter rail (× 0.85 master ride = 2.38 > 1) sticks at 0.95
 * instead of exploding.
 *
 * HONEST SHAPE (review round #2 — the old "musical saturation, not
 * distortion" line was half the story): this curve is a SMOOTH KNEE
 * WITHIN [-1, 1] and a FLAT RAIL BEYOND. Inside the knee the
 * derivative is continuous (slope ceiling/tanh(1) ≈ 1.25 at zero
 * input, falling through the operating range: ≈ 0.83 at the ducked
 * 0.656, ≈ 0.52 at the curve edge — a gentle makeup ride on quiet
 * material). Past ±1 the clamped extension has a DERIVATIVE
 * DISCONTINUITY at ±1: anything riding past full-scale gets
 * flat-topped peaks — odd harmonics, REAL distortion — while
 * material inside the knee saturates smoothly. The timbral
 * asymmetry is a consequence, not a rounding error: at unity master
 * the typical active voice (1.148 pre-limit) sat ABOVE full-scale
 * and flat-topped on exactly the lead track while the ducked
 * background (0.656) stayed clean; the 0.85 headroom ride
 * (MASTER_BUS_GAIN) brings the typical active voice back to 0.976 —
 * inside the knee — but extreme rails (the acknowledged 2.8) still
 * land on the flat rail.
 *
 * PRE-LIMITER SEPARATION TRUTH (review round #1): the timeline's
 * 1.4 / 0.8 = 1.75 ≈ +4.86 dB boost-vs-duck separation is a
 * PRE-LIMITER bound on the voice gains ONLY — the knee does NOT
 * preserve it at the feature's own operating levels. Post-limit at
 * the typical levels through the 0.85 ride: active 1.148 × 0.85 =
 * 0.976 → ≈ 0.937; ducked 0.656 × 0.85 = 0.558 → ≈ 0.631;
 * separation ≈ +3.4 dB (at unity master the active voice clamped to
 * the 0.95 rail and the ducked rode the knee to 0.718 — only
 * ≈ +2.43 dB). engine.test.ts pins the compressed numbers so the
 * next "still not louder" report gets diagnosed from truth, not
 * brochure.
 *
 * @throws RangeError when `samples` is not an integer ≥ 2 (a curve
 *   needs two distinct points to describe a slope).
 */
export function buildSoftClipCurve(
  samples: number = SOFT_CLIP_CURVE_SAMPLES,
): Float32Array {
  if (!Number.isInteger(samples) || samples < 2) {
    throw new RangeError('soft-clip curve needs at least 2 samples');
  }
  const curve = new Float32Array(samples);
  const normalization = Math.tanh(1);
  for (let i = 0; i < samples; i += 1) {
    const input = (2 * i) / (samples - 1) - 1; // [-1, 1]
    curve[i] = (SOFT_CLIP_CEILING * Math.tanh(input)) / normalization;
  }
  return curve;
}

/** The master bus: voices → masterGain → soft-clip limiter →
 *  destination (the engine's topology — built once per context,
 *  torn down with it on dispose()). */
interface MasterBus {
  readonly masterGain: PlaybackGainLike;
  readonly limiter: PlaybackWaveShaperLike;
}

function createMasterBus(context: PlaybackAudioContextLike): MasterBus {
  const masterGain = context.createGain();
  masterGain.gain.value = MASTER_BUS_GAIN;
  const limiter = context.createWaveShaper();
  limiter.curve = buildSoftClipCurve();
  limiter.oversample = '4x';
  masterGain.connect(limiter);
  limiter.connect(context.destination);
  return { masterGain, limiter };
}

export interface EngineStartInput {
  readonly document: TabDocument;
  readonly metronomeEnabled: boolean;
  readonly loopEnabled: boolean;
  /** Resolved loop region (measure indexes); null = whole song. */
  readonly loopBounds: LoopBounds | null;
  /** Solo/mute sets — collapsed into the audible-track set here. */
  readonly soloTrackIds: ReadonlySet<string>;
  readonly mutedTrackIds: ReadonlySet<string>;
  /** The ACTIVE track id (editorStore.selectedTrackId — the track
   *  the user's selection addresses): its voices take the active-
   *  track loudness boost and every other AUDIBLE track the
   *  inactive-track duck (ACTIVE_TRACK_GAIN_MULTIPLIER +
   *  INACTIVE_TRACK_DUCK_GAIN in timeline.ts). null = no boost AND
   *  no duck anywhere. The split rides the timeline build, so a
   *  mid-play selection flip takes effect on SUBSEQUENTLY
   *  SCHEDULED voices only — the voices already sounding keep their
   *  gain (the engine's resync silences the committed-but-unfired
   *  ones and re-schedules them fresh). */
  readonly activeTrackId: string | null;
  /** The LIVE loop flag (P5.3): the engine hands it to the scheduler,
   *  which evaluates it when playback reaches the end of the current
   *  pass — the pure-attribute contract (toggling the flag mid-play
   *  never restarts or resyncs the run). Undefined = always on (the
   *  legacy wrap-at-region-end semantics); the controller always
   *  passes a store-reading getter. */
  readonly readLoopEnabled?: () => boolean;
  /** Timeline seconds the pass should BEGIN at — the transport start
   *  position (P4 follow-up: the selected note's onset, resolved by
   *  startPosition.ts). Consulted ONLY by start(); resync keeps the
   *  playhead and ignores this field. Undefined = the transport start
   *  (0, or the loop region's start when looping). The scheduler
   *  clamps the anchor into the current pass regardless. */
  readonly startAtSec?: number;
}

export interface PlaybackEngine {
  /** Create/resume the context and start the transport. Called ONLY
   *  from a user gesture (the controller guarantees it).
   *
   * @throws Error when WebAudio is unavailable or context creation
   *   fails — the caller must not flip the transport UI on failure.
   */
  start(input: EngineStartInput): void;
  /** Stop the scheduler and silence every live voice now. */
  stop(): void;
  /** Rebuild the timeline from fresh input while running (document
   *  edits, S/M flips, metronome/loop toggles). `restartLoop` re-
   *  anchors to the loop start instead of keeping the playhead. */
  resync(input: EngineStartInput, restartLoop: boolean): void;
  /** Release the audio context (the controller disposes the engine
   *  when its route unmounts — P4 review #2: the context must not
   *  outlive its mount). Idempotent; safe when no context was ever
   *  created; a later start() builds a fresh one. */
  dispose(): void;
  isRunning(): boolean;
  /** The scheduler's current timeline position (seconds), read
   *  straight from the audio clock — null when no run is active
   *  (never started / stopped / passed the timeline end). The
   *  playhead overlay reads this per frame: the engine is the audio
   *  truth, the playback store is the UI's truth, and the playhead
   *  follows the clock (P4.2). */
  playheadSec(): number | null;
}

export interface PlaybackEngineOptions {
  /** Context factory (default: the platform AudioContext). Injected
   *  so unit tests run headlessly. */
  readonly createAudioContext?: () => PlaybackAudioContextLike;
  readonly timers?: PlaybackTimerFactory;
  /** Fired when a non-looping pass reaches its end (the controller
   *  flips the transport UI back to stopped). */
  readonly onTimelineEnd?: () => void;
  /** Async start failure — the context refused to resume (P4 review
   *  #3): the controller routes it through the startError channel
   *  like a synchronous start failure. */
  readonly onStartError?: (message: string) => void;
}

interface LiveVoice {
  readonly source: {
    stop(when?: number): void;
    disconnect(): void;
  };
  /** Audio-clock seconds the source was scheduled to sound at —
   *  resync silences the committed-but-unfired voices with it (see
   *  silenceUnfiredVoices). */
  readonly fireAt: number;
}

export function createPlaybackEngine(
  options: PlaybackEngineOptions = {},
): PlaybackEngine {
  const createAudioContext =
    options.createAudioContext ?? defaultCreateAudioContext;
  const timers = options.timers;

  let context: PlaybackAudioContextLike | null = null;
  // The master bus lives and dies WITH its context: built on the
  // first start(), reset per run, torn down on dispose().
  let masterBus: MasterBus | null = null;
  let scheduler: PlaybackScheduler | null = null;
  const liveVoices = new Set<LiveVoice>();
  // Voice-buffer cache: pitch × duration × rate × the resolved voice
  // parameters (P5.13 — the key is complete: the KS seed derives
  // from the pitch, and every timbre knob rides the voice numbers).
  const voiceBuffers = new Map<string, PlaybackAudioBufferLike>();

  function requireContext(): PlaybackAudioContextLike {
    if (context === null) {
      throw new Error(
        'playback engine used without an audio context (gesture required)',
      );
    }
    return context;
  }

  /** The master bus invariant: a live run always has one (start()
   *  builds it with the context; dispose() drops it with the
   *  close). Same failure posture as requireContext — a sink that
   *  outran the run is a bug, not a degrade path. (Review round #3:
   *  a bus-construction failure no longer lands HERE — start()
   *  rolls the half-built context back instead of stranding the
   *  engine with a live context and a null bus, which used to make
   *  every later start() die with this misleading message.) */
  function requireMasterBus(): MasterBus {
    if (masterBus === null || context === null) {
      throw new Error(
        'playback engine used without a master bus (start() required)',
      );
    }
    return masterBus;
  }

  /** Cache the rendered buffer under `key` — `render` runs ONLY on a
   *  MISS (P4 review sweep: the map is checked BEFORE the DSP
   *  evaluates; a cache hit must not pay for a re-render). */
  function bufferFor(
    key: string,
    render: () => Float32Array,
  ): PlaybackAudioBufferLike {
    const ctx = requireContext();
    const cached = voiceBuffers.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const samples = render();
    const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
    buffer.getChannelData(0).set(samples);
    voiceBuffers.set(key, buffer);
    return buffer;
  }

  function voiceBufferFor(event: ScheduledNoteEvent): PlaybackAudioBufferLike {
    const ctx = requireContext();
    const voice = event.voice;
    // The cache key covers EVERY input to the render: pitch ×
    // duration × rate (the classic key) plus the resolved voice
    // parameters (P5.13) — two tracks on the same pitch with
    // different instruments (or a course's upper vs lower string)
    // are different buffers, and the numbers are the truth (the
    // resolution is pure, so equal numbers = equal render).
    const key =
      voice === undefined
        ? `pluck|${event.midi}|${event.durationSec.toFixed(3)}|${ctx.sampleRate}`
        : `pluck|${event.midi}|${event.durationSec.toFixed(3)}|${ctx.sampleRate}|${voice.profileId}|${voice.loopDamping.toFixed(6)}|${voice.burstSmooth.toFixed(4)}|${voice.attackSec.toFixed(4)}|${voice.bodyResonanceHz.toFixed(1)}|${voice.bodyResonance.toFixed(3)}|${voice.frequencyDetuneCents.toFixed(2)}`;
    return bufferFor(key, () =>
      renderPluckedString({
        frequencyHz: midiToFrequency(event.midi),
        sampleRate: ctx.sampleRate,
        durationSec: event.durationSec,
        ...(voice !== undefined ? { voice } : {}),
      }),
    );
  }

  function clickBufferFor(event: ScheduledClickEvent): PlaybackAudioBufferLike {
    const ctx = requireContext();
    return bufferFor(
      `click|${event.accent ? 'accent' : 'beat'}|${ctx.sampleRate}`,
      () =>
        renderClickBuffer({
          sampleRate: ctx.sampleRate,
          accent: event.accent,
        }),
    );
  }

  function fire(event: PlaybackEvent, fireAt: number): void {
    const ctx = requireContext();
    if (event.kind === 'note' && liveVoices.size >= MAX_POLYPHONY) {
      // Polyphony ceiling: drop the excess note, never a click.
      return;
    }
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    source.buffer =
      event.kind === 'note' ? voiceBufferFor(event) : clickBufferFor(event);
    gain.gain.value = event.kind === 'note' ? event.gain : 1;
    source.connect(gain);
    // Voices feed the MASTER BUS (→ soft limiter → destination),
    // never the destination directly — the sum rides one place
    // where the limiter can keep it under the ceiling.
    gain.connect(requireMasterBus().masterGain);
    try {
      source.start(fireAt);
    } catch {
      // A fire time the platform rejects (should not happen — times
      // come from the audio clock): drop the voice, keep the mix.
      source.disconnect();
      return;
    }
    // Only successfully-started voices are tracked (start() may
    // point at a FUTURE time — those are stopped immediately by
    // stop(), which is legal once start() has been called). The
    // fire time rides along: resync needs it to tell "already
    // sounding" from "committed but unfired".
    const voice: LiveVoice = { source, fireAt };
    source.onended = () => {
      liveVoices.delete(voice);
    };
    liveVoices.add(voice);
  }

  function stopVoices(): void {
    const now = context?.currentTime ?? 0;
    for (const voice of liveVoices) {
      try {
        voice.source.stop(now);
      } catch {
        // A source the platform already finished cannot be stopped —
        // silence is the goal, and it already is.
      }
    }
    liveVoices.clear();
  }

  /** Silence the committed-but-unfired voices (P4 review #1): the
   *  lookahead window commits sources whose fire time is still in
   *  the FUTURE, and a replacement scheduler re-anchors and
   *  RE-SCHEDULES those exact events — leaving the committed
   *  sources alive would double-fire the note at the same
   *  audio-clock instant (the +6 dB pop). Voices already sounding
   *  keep ringing (the mix continues across the edit). */
  function silenceUnfiredVoices(): void {
    if (context === null) {
      return;
    }
    const now = context.currentTime;
    for (const voice of liveVoices) {
      if (voice.fireAt <= now) {
        continue;
      }
      try {
        voice.source.stop(now);
      } catch {
        // A source the platform already finished cannot be stopped —
        // silence is the goal, and it already is.
      }
      liveVoices.delete(voice);
    }
  }

  function buildRun(input: EngineStartInput): {
    timeline: PlaybackTimeline;
    loopStartSec: number | null;
    loopEndSec: number | null;
    loopArmedAtStart: boolean;
    readLoopEnabled: () => boolean;
  } {
    const timelineOptions: TimelineOptions = {
      metronomeEnabled: input.metronomeEnabled,
      includedTrackIds: audibleTrackIds(
        input.document,
        input.soloTrackIds,
        input.mutedTrackIds,
      ),
      activeTrackId: input.activeTrackId,
    };
    const timeline = buildTimeline(input.document, timelineOptions);
    // P5.3: the region rides the snapshot REGARDLESS of the flag —
    // the flag is a pure attribute evaluated at pass end, so a
    // mid-play toggle ON still has its wrap target. The pass REGION
    // (what the pass covers) follows the flag at creation: armed →
    // the region; off → the whole song.
    const bounds = loopBoundsToSeconds(
      timeline.measureTimings,
      input.loopBounds,
    );
    return {
      timeline,
      loopStartSec: bounds?.startSec ?? null,
      loopEndSec: bounds?.endSec ?? null,
      loopArmedAtStart: input.loopEnabled,
      readLoopEnabled: input.readLoopEnabled ?? (() => true),
    };
  }

  function makeScheduler(input: EngineStartInput): PlaybackScheduler {
    const ctx = requireContext();
    const {
      timeline,
      loopStartSec,
      loopEndSec,
      loopArmedAtStart,
      readLoopEnabled,
    } = buildRun(input);
    return createScheduler({
      events: timeline.events,
      clock: { now: () => ctx.currentTime },
      sink: { fire },
      loopStartSec,
      loopEndSec,
      loopArmedAtStart,
      readLoopEnabled,
      timelineEndSec: timeline.durationSec,
      onTimelineEnd: () => {
        // The scheduler already stopped itself; clear the reference
        // so isRunning() tells the truth, then let the controller
        // flip the transport UI.
        scheduler = null;
        options.onTimelineEnd?.();
      },
      ...(timers !== undefined ? { timers } : {}),
    });
  }

  function stopEngine(): void {
    scheduler?.stop();
    scheduler = null;
    stopVoices();
  }

  return {
    start(input) {
      // Idempotent guard: a second start (double gesture racing the
      // store) replaces the run instead of leaking its timer.
      stopEngine();
      if (context === null) {
        // Two-step init with rollback (review round #3, reviewer's
        // pick: try/catch → the context stays null). The bus is
        // built into LOCALS and both are assigned ONLY after the
        // bus succeeds, so a bus-construction throw can never
        // strand the engine with a live context and a null bus —
        // the old failure mode made every later start() die in
        // requireMasterBus() with a misleading "start() required"
        // message, unrecoverable until dispose(). On failure the
        // half-built context is CLOSED (Chrome caps LIVE contexts
        // per page — it must not leak) and the error propagates as
        // a start failure like any other; the next start() retries
        // cleanly on a fresh context (pinned in engine.test.ts).
        const freshContext = createAudioContext();
        let freshBus: MasterBus;
        try {
          freshBus = createMasterBus(freshContext);
        } catch (error) {
          if (freshContext.state !== 'closed') {
            freshContext.close();
          }
          throw error;
        }
        context = freshContext;
        masterBus = freshBus;
      }
      const ctx = context;
      // The engine owns the master bus level: every run resets it
      // to MASTER_BUS_GAIN (the documented 0.85 ≈ −1.4 dB headroom
      // ride — the loudness decisions live per-voice in the
      // timeline; the bus is the limiter's input, not a fader).
      requireMasterBus().masterGain.gain.value = MASTER_BUS_GAIN;
      if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
        // The gesture that led here is what un-suspends the context
        // (autoplay policy: creation/resume only on user gesture).
        // A rejection is NOT swallowed (P4 review #3): the run cannot
        // sound against a suspended clock, so it stops itself and
        // reports through the start-failure channel.
        void ctx.resume().catch((error: unknown) => {
          stopEngine();
          options.onStartError?.(
            error instanceof Error ? error.message : String(error),
          );
        });
      }
      const created = makeScheduler(input);
      scheduler = created;
      // The start position (P4 follow-up): the scheduler anchors the
      // pass at it (clamped into the pass — a selection outside the
      // loop region never reaches here: startPosition.ts already let
      // the loop win).
      scheduler.start(input.startAtSec);
    },

    stop() {
      stopEngine();
    },

    resync(input, restartLoop) {
      if (scheduler === null) {
        return;
      }
      const playheadSec = scheduler.playheadSec();
      scheduler.stop();
      // BEFORE the replacement scheduler re-anchors: it re-schedules
      // everything from the playhead on, so the old run's
      // committed-but-unfired voices must die now (double-fire —
      // P4 review #1).
      silenceUnfiredVoices();
      const created = makeScheduler(input);
      scheduler = created;

      if (restartLoop) {
        // Loop re-anchor: play the (new) region from its start.
        scheduler.start();
        return;
      }
      // Keep the music position across the edit. A playhead outside
      // the new loop region (selection moved / region shrank) falls
      // back to the region start; past the timeline end the tick
      // wraps or reports the end, like a natural pass-out.
      scheduler.start(playheadSec);
    },

    isRunning() {
      return scheduler !== null && scheduler.isRunning();
    },

    playheadSec() {
      // Local binding: the scheduler reference is closure-mutated
      // (resync/timeline-end swap it), so the running check runs
      // against a frozen copy before reading the clock.
      const active = scheduler;
      if (active === null || !active.isRunning()) {
        return null;
      }
      return active.playheadSec();
    },

    dispose() {
      stopEngine();
      // The cached buffers were rendered INTO the context being
      // closed — drop the cache with it (a reused engine re-renders
      // into the fresh context instead of riding stale buffers).
      voiceBuffers.clear();
      // Tear the master chain down WITH its context: the limiter
      // must not stay wired to a destination the engine is about to
      // close (a later start() builds a fresh bus on a fresh
      // context).
      if (masterBus !== null) {
        masterBus.limiter.disconnect();
        masterBus.masterGain.disconnect();
        masterBus = null;
      }
      if (context !== null && context.state !== 'closed') {
        context.close();
      }
      context = null;
    },
  };
}

function defaultCreateAudioContext(): PlaybackAudioContextLike {
  if (typeof AudioContext === 'undefined') {
    throw new Error('WebAudio is unavailable in this browser');
  }
  return new AudioContext();
}
