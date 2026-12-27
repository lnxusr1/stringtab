/**
 * Playback contracts (P4.1; 05 F6 — FR-6.1/FR-6.2, mini-spec §P4.1).
 *
 * The playback module is pure logic + injected boundaries: the
 * scheduler takes a CLOCK and a SINK as parameters, the audio engine
 * takes an AudioContext FACTORY, and the timer pair is injectable —
 * so the whole transport is unit-testable headlessly (the vitest
 * environment is node; no WebAudio, no DOM). The real wiring lives in
 * ./engine.ts + ./controller.ts.
 *
 * Time model (documented judgment calls — 05 pins none of these):
 *  - All times are SECONDS on the audio clock. A measure's length is
 *    `numerator * beatSeconds` where the beat is the 1/denominator
 *    note (the grid.ts convention: 4/4 beat = quarter; 6/8 beat =
 *    eighth — the naive `numerator * 60/bpm` is WRONG for compound
 *    meters). The tempo map integrates per measure: the last event
 *    with `measureIndex <= m` wins (same pattern as the layout
 *    engine's time-signature resolution).
 *  - Note onsets are ABSOLUTE slot offsets (the owner's post-P3.6
 *    model); legacy documents (no onsets) normalize through the same
 *    shared helper the editor store uses (DRY — one onset truth).
 *  - A note SOUNDS from its onset for its SPAN (onset spacing to the
 *    next onset / measure end), floored/capped by the ring window:
 *    tab carries no damping marks, so a pluck rings naturally
 *    (MIN/MAX_RING_SEC bound the buffer cost + polyphony, not the
 *    notation).
 */

/** Resolved per-note synth voice parameters (P5.13; 06 §P5.13).
 *
 *  The numbers the Karplus-Strong voice renders with: the track's
 *  instrument profile (instrumentProfiles.ts) folded with the note's
 *  context — per-string gauge falloff by SOUNDING pitch, paired-
 *  course shimmer, drone variant. Produced by resolveNoteVoice at
 *  timeline-build time; consumed by the engine (render + cache key)
 *  and pinned by the profile tests. Plain numbers by design: the
 *  engine must not re-derive anything at fire time.
 *
 *  ABSENT on an event = the classic KS defaults (synth.ts's anchors)
 *  — the legacy seam: buildTimeline always attaches a voice, but
 *  hand-built events (scheduler-test fakes, future consumers) stay
 *  valid without one. */
export interface PlaybackVoiceParams {
  /** The profile the track's instrument resolved to (cache-key +
   *  diagnostics; 'generic' = the unknown/custom-instrument fallback). */
  readonly profileId: string;
  /** Per-loop amplitude retention (decay length); clamped to
   *  [LOOP_DAMPING_MIN, LOOP_DAMPING_MAX] at resolution. */
  readonly loopDamping: number;
  /** Burst one-pole smoothing (0 = white/bright .. 0.95 = dark). */
  readonly burstSmooth: number;
  /** Attack ramp length in seconds (0 = instant pluck transient). */
  readonly attackSec: number;
  /** Body resonance peak center (Hz; validated < Nyquist at render). */
  readonly bodyResonanceHz: number;
  /** Body resonance amount (0..1 → pole radius in synth.ts). */
  readonly bodyResonance: number;
  /** Frequency detune in cents (paired-course shimmer: the upper
   *  string of a course; 0 = no detune). */
  readonly frequencyDetuneCents: number;
}

/** One plucked note on the timeline (a Karplus-Strong voice). */
export interface ScheduledNoteEvent {
  readonly kind: 'note';
  /** Timeline seconds from transport start. */
  readonly timeSec: number;
  /** Voice render length in seconds (ring window, not notation). */
  readonly durationSec: number;
  /** Sounding MIDI pitch (tuning open string + fret, as-written). */
  readonly midi: number;
  /** Post-fader linear gain (dynamics × master volume × the
   *  active-track boost / inactive-track duck — see
   *  ACTIVE_TRACK_GAIN_MULTIPLIER + INACTIVE_TRACK_DUCK_GAIN in
   *  timeline.ts; × the profile's drone gain scale on drone-string
   *  notes, P5.13). */
  readonly gain: number;
  readonly trackId: string;
  /** The resolved synth voice (P5.13) — absent = the classic KS
   *  defaults (see {@link PlaybackVoiceParams}). */
  readonly voice?: PlaybackVoiceParams;
}

/** One metronome click (FR-6.2): accent = measure head. */
export interface ScheduledClickEvent {
  readonly kind: 'click';
  readonly timeSec: number;
  readonly accent: boolean;
}

export type PlaybackEvent = ScheduledNoteEvent | ScheduledClickEvent;

/** The resolved event stream + its end (one full pass, no loop). */
export interface PlaybackTimeline {
  /** Sorted by timeSec (stable: same-time events keep document order). */
  readonly events: readonly PlaybackEvent[];
  /** Timeline end in seconds (last measure's end). */
  readonly durationSec: number;
  /** Per-measure timing table (the tempo map, resolved). */
  readonly measureTimings: readonly MeasureTiming[];
}

/** One repeat pass of a measure on the expanded timeline (P5.11; 06
 *  §P5.11). A measure revisited by a repeat region occupies SEVERAL
 *  disjoint windows; each visit is one of them. */
export interface RepeatVisit {
  /** Visit start in timeline seconds. */
  readonly startSec: number;
  /** The measure's notation length (seconds) — every visit is one
   *  full measure. */
  readonly durationSec: number;
}

/** One measure's resolved tempo/grid timing. */
export interface MeasureTiming {
  readonly measureIndex: number;
  /** Start time in seconds (integrated tempo map). P5.11: the FIRST
   *  visit's start — a repeated measure's later visits ride `visits`.
   *  Loop bounds, the transport start and the playhead all address
   *  this window (recorded contract). */
  readonly startSec: number;
  /** Length in seconds (numerator beats × beat seconds) — ONE visit
   *  (a revisit replays the full measure). */
  readonly durationSec: number;
  /** Beats per measure (= the numerator; beat = 1/denominator note). */
  readonly beats: number;
  /** Seconds per beat. */
  readonly beatSec: number;
  /** The measure's repeat visits (P5.11) — ABSENT (or a single
   *  entry) when the measure is not revisited: the flat case keeps
   *  the pre-P5.11 shape exactly (startSec/durationSec stay the one
   *  window every consumer reads). Present with >1 entries when a
   *  paired repeat region replays the measure: time-ordered, each a
   *  full measure. Consumers that care about revisits (the loop
   *  region's end, the playhead mapping) read this; consumers that
   *  address the measure's NOTATION position (the transport start)
   *  keep reading startSec. */
  readonly visits?: readonly RepeatVisit[];
}

/** Loop region as MEASURE indexes (inclusive end) — index-space stays
 *  valid across document edits; the scheduler converts to seconds.
 *
 *  P4.1 bounds = the selected note's measure ("current measure") or,
 *  with no selection, the whole song. The editor has ONE-note
 *  selection (editorStore module doc); when range selection lands,
 *  a range maps onto these indexes with no API change (the mini-spec's
 *  "selection range" case). */
export interface LoopBounds {
  readonly startMeasure: number;
  /** Inclusive. */
  readonly endMeasure: number;
}

/** The injectable audio clock (AudioContext.currentTime in prod). */
export interface PlaybackClock {
  now(): number;
}

/** Where scheduled events go. The engine's sink renders voices; unit
 *  tests record them. `fireAt` is AUDIO-CLOCK seconds (already
 *  converted from timeline space by the scheduler). */
export interface PlaybackSink {
  fire(event: PlaybackEvent, fireAt: number): void;
}

/** Timer pair injection (the scheduler's slow clock). Defaults are
 *  the platform's setInterval/clearInterval. The handle is an OPAQUE
 *  token to this module (typed unknown — the fake-timer implementations
 *  in tests hand back whatever their registry likes). */
export type PlaybackTimerHandle = unknown;
export interface PlaybackTimerFactory {
  setTimer(callback: () => void, intervalMs: number): PlaybackTimerHandle;
  clearTimer(handle: PlaybackTimerHandle): void;
}

/** Scheduler tuning knobs (defaults documented on the constants). */
export interface SchedulerTuning {
  /** How far ahead of the audio clock events are scheduled (s). */
  readonly lookaheadSec: number;
  /** Slow-clock wake-up period (ms). */
  readonly timerIntervalMs: number;
}

/** Minimal structural view of WebAudio — the real AudioContext
 *  satisfies it; tests inject fakes. Kept to the members the engine
 *  actually touches (structural typing does the rest). */
export interface PlaybackAudioContextLike {
  readonly currentTime: number;
  readonly sampleRate: number;
  /** 'interrupted' is iOS Safari's suspended-by-phone-call state —
   *  it takes a resume() like 'suspended' does. */
  readonly state: 'closed' | 'running' | 'suspended' | 'interrupted';
  readonly destination: object;
  resume(): Promise<void>;
  /** Release the context (P4 review #2): Chrome caps LIVE
   *  AudioContexts per page, so the engine closes it on dispose —
   *  navigating library↔editor must not burn one per trip. The
   *  platform signature returns Promise<void>; the void shape stays
   *  assignable both ways (the engine ignores the result). */
  close(): void;
  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number,
  ): PlaybackAudioBufferLike;
  createBufferSource(): PlaybackAudioBufferSourceLike;
  createGain(): PlaybackGainLike;
  /** The master bus's soft limiter is a WaveShaper (engine.ts) —
   *  the engine needs the factory to build voices → master →
   *  limiter → destination. */
  createWaveShaper(): PlaybackWaveShaperLike;
}

export interface PlaybackAudioBufferLike {
  readonly duration: number;
  readonly length: number;
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  getChannelData(channel: number): Float32Array;
}

export interface PlaybackAudioBufferSourceLike {
  buffer: PlaybackAudioBufferLike | null;
  /** The platform signature carries an Event argument; the engine
   *  never reads it — the shape stays assignable both ways. */
  onended: ((ev: Event) => void) | null;
  connect(destination: object): unknown;
  start(when?: number): void;
  stop(when?: number): void;
  disconnect(): void;
}

export interface PlaybackGainLike {
  readonly gain: { value: number };
  connect(destination: object): unknown;
  /** The engine tears the master bus down on dispose — the gain
   *  nodes must be disconnectable, not just connectable. */
  disconnect(): void;
}

/** Minimal structural view of a WebAudio WaveShaperNode — the
 *  master bus's soft-clip limiter (engine.ts). Kept to the members
 *  the engine actually touches (structural typing does the rest). */
export interface PlaybackWaveShaperLike {
  /** The transfer curve sampled over input [-1, 1] — the engine
   *  installs the tanh soft-clip curve (ceiling ~0.95 full-scale).
   *  Inputs beyond the curve's range clamp to its endpoints. */
  curve: Float32Array | null;
  /** Antialiasing mode — the engine picks '4x': the soft clip is
   *  nonlinear and would alias at 'none'. */
  oversample: 'none' | '2x' | '4x';
  connect(destination: object): unknown;
  disconnect(): void;
}
