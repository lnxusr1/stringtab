/**
 * Engine pins (P4.1) — the audio-side glue, tested against a FAKE
 * AudioContext (the vitest environment is node; there is no WebAudio
 * here, and that is the point: the engine's logic — context lifecycle,
 * buffer caching, voice tracking, polyphony, the master-bus wiring —
 * runs headlessly).
 *
 * The autoplay pin lives here too: the context factory is untouched
 * until start() (which the controller only calls from a gesture).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildSoftClipCurve,
  createPlaybackEngine,
  MASTER_BUS_GAIN,
  MAX_POLYPHONY,
  SOFT_CLIP_CEILING,
  SOFT_CLIP_CURVE_SAMPLES,
  type EngineStartInput,
} from './engine';
import { DEFAULT_LOOKAHEAD_SEC } from './scheduler';
import * as synthModule from './synth';
import {
  ACTIVE_TRACK_GAIN_MULTIPLIER,
  INACTIVE_TRACK_DUCK_GAIN,
} from './timeline';
import { buildFixtureDocument } from './testFixtures';
import type { TabDocument, Track } from '../../core/model/types';
import type {
  PlaybackAudioBufferLike,
  PlaybackAudioContextLike,
} from './types';

// P4 review sweep: the engine must consult the buffer cache BEFORE
// evaluating renderPluckedString (render on miss only). The module
// mock delegates to the real synth, so every other pin runs
// unchanged — the spy just counts the renders.
vi.mock('./synth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./synth')>();
  return {
    ...actual,
    renderPluckedString: vi.fn(actual.renderPluckedString),
  };
});

const renderPluckedStringSpy = vi.mocked(synthModule.renderPluckedString);

beforeEach(() => {
  renderPluckedStringSpy.mockClear();
});

/** The fake gain node records WHERE it connected — the master-bus
 *  topology pins read the wiring (voice → master → limiter →
 *  destination), not just the gain values. */
class FakeGainNode {
  readonly gain = { value: 1 };
  readonly connectedTo: object[] = [];
  disconnected = false;
  connect(destination: object): unknown {
    this.connectedTo.push(destination);
    return this;
  }
  disconnect(): void {
    this.disconnected = true;
  }
}

/** The fake WaveShaper records the installed curve/oversample and
 *  its wiring (the soft limiter sits between the master bus and the
 *  destination). */
class FakeWaveShaperNode {
  curve: Float32Array | null = null;
  oversample: 'none' | '2x' | '4x' = 'none';
  readonly connectedTo: object[] = [];
  disconnected = false;
  connect(destination: object): unknown {
    this.connectedTo.push(destination);
    return this;
  }
  disconnect(): void {
    this.disconnected = true;
  }
}

class FakeSource {
  buffer: PlaybackAudioBufferLike | null = null;
  onended: ((ev: Event) => void) | null = null;
  connected = false;
  disconnected = false;
  readonly startTimes: number[] = [];
  readonly stopCalls: number[] = [];
  /** The node source.connect() received — the engine wires
   *  source → voice gain → MASTER BUS → limiter → destination, so
   *  this is the voice's gain node (the boost/duck pins read its
   *  value: the unit-level seam the owner asked for — gain recorded
   *  at the sink boundary, never measured from audio). */
  connectedGain: FakeGainNode | null = null;

  connect(destination: object): unknown {
    this.connected = true;
    this.connectedGain = destination as FakeGainNode;
    return this;
  }
  start(when?: number): void {
    this.startTimes.push(when ?? 0);
  }
  stop(when?: number): void {
    this.stopCalls.push(when ?? 0);
  }
  disconnect(): void {
    this.disconnected = true;
  }
}

class FakeAudioContext implements PlaybackAudioContextLike {
  currentTime = 0;
  sampleRate = 44100;
  state: 'closed' | 'running' | 'suspended' | 'interrupted' = 'running';
  destination = {};
  readonly sources: FakeSource[] = [];
  readonly gains: FakeGainNode[] = [];
  readonly waveShapers: FakeWaveShaperNode[] = [];
  resumeCalls = 0;
  /** P4 review #3 pin: the platform denies the un-suspend. */
  resumeRejects = false;
  /** P4 review #2 pin: the dispose close-spy. */
  closeCalls = 0;
  buffersCreated = 0;

  resume(): Promise<void> {
    this.resumeCalls += 1;
    return this.resumeRejects
      ? Promise.reject(new Error('resume refused by the platform'))
      : Promise.resolve();
  }
  close(): void {
    this.closeCalls += 1;
    this.state = 'closed';
  }
  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number,
  ): PlaybackAudioBufferLike {
    this.buffersCreated += 1;
    const data = new Float32Array(length);
    return {
      duration: length / sampleRate,
      length,
      sampleRate,
      numberOfChannels,
      getChannelData: () => data,
    };
  }
  createBufferSource(): FakeSource {
    const source = new FakeSource();
    this.sources.push(source);
    return source;
  }
  createGain(): FakeGainNode {
    const gainNode = new FakeGainNode();
    this.gains.push(gainNode);
    return gainNode;
  }
  createWaveShaper(): FakeWaveShaperNode {
    const shaper = new FakeWaveShaperNode();
    this.waveShapers.push(shaper);
    return shaper;
  }
}

/** The master-bus gain node — the one whose output feeds a
 *  WaveShaper (the engine builds voices → master → limiter →
 *  destination; the master gain is the only node feeding a
 *  shaper). */
function masterGainOf(context: FakeAudioContext): FakeGainNode | undefined {
  return context.gains.find((gain) =>
    gain.connectedTo.some((target) =>
      context.waveShapers.some((shaper) => shaper === target),
    ),
  );
}

/** Every gain node that is NOT the master bus (the per-voice gains). */
function voiceGainsOf(context: FakeAudioContext): FakeGainNode[] {
  const master = masterGainOf(context);
  return context.gains.filter((gain) => gain !== master);
}

/** WebAudio WaveShaper semantics for a curve over [-1, 1]: inputs
 *  beyond the range clamp to the endpoint samples, in-range inputs
 *  linearly interpolate between the stored samples. The post-limit
 *  pin runs REAL operating levels through the curve the engine
 *  builds (not a re-derived tanh) — the installed curve is the
 *  truth (review round #1). */
function applyCurveAt(curve: Float32Array, input: number): number {
  if (input >= 1) {
    return curve[curve.length - 1];
  }
  if (input <= -1) {
    return curve[0];
  }
  const position = ((input + 1) / 2) * (curve.length - 1);
  const lowerIndex = Math.floor(position);
  const fraction = position - lowerIndex;
  return (
    curve[lowerIndex] + (curve[lowerIndex + 1] - curve[lowerIndex]) * fraction
  );
}

interface FakeTimers {
  readonly callbacks: Array<() => void>;
  setTimer(callback: () => void): number;
  clearTimer(): void;
}

function createFakeTimers(): FakeTimers {
  const callbacks: Array<() => void> = [];
  return {
    callbacks,
    setTimer: (callback) => {
      callbacks.push(callback);
      return callbacks.length;
    },
    clearTimer: () => undefined,
  };
}

function startInput(
  document = buildFixtureDocument(),
  overrides: Partial<EngineStartInput> = {},
): EngineStartInput {
  return {
    document,
    metronomeEnabled: false,
    loopEnabled: false,
    loopBounds: null,
    soloTrackIds: new Set<string>(),
    mutedTrackIds: new Set<string>(),
    activeTrackId: null,
    ...overrides,
  };
}

/** Two tracks playing the SAME pitch at the SAME onset (identical
 *  tunings → identical MIDI + duration → one buffer-cache key). */
function buildSamePitchDocument(): TabDocument {
  function trackOf(id: string): Track {
    return {
      id,
      name: id.toUpperCase(),
      instrument: {
        kind: 'fretted',
        instrumentId: 'guitar',
        tuning: { strings: [40, 45, 50, 55, 59, 64] },
      },
      connected: true,
      measures: [
        {
          clef: 'tab',
          voices: [
            {
              notes: [
                {
                  string: 5,
                  fret: 0,
                  duration: { base: 'quarter', dots: 0, triplet: false },
                  onset: 0,
                },
              ],
            },
          ],
        },
      ],
    };
  }
  return buildFixtureDocument({ tracks: [trackOf('a'), trackOf('b')] });
}

describe('createPlaybackEngine — context lifecycle', () => {
  it('does NOT create the AudioContext until start() (autoplay policy)', () => {
    // GIVEN an engine with a factory spy:
    let factoryCalls = 0;
    const engine = createPlaybackEngine({
      createAudioContext: () => {
        factoryCalls += 1;
        return new FakeAudioContext();
      },
    });

    // WHEN the engine is merely constructed and asked about state,
    // THEN the factory has not been touched (no context, no gesture
    // violation — the constructor is inert):
    expect(factoryCalls).toBe(0);
    expect(engine.isRunning()).toBe(false);
  });

  it('creates and resumes the context inside start() only', () => {
    // GIVEN a suspended fake context and a factory spy:
    let factoryCalls = 0;
    const context = new FakeAudioContext();
    context.state = 'suspended';
    const engine = createPlaybackEngine({
      createAudioContext: () => {
        factoryCalls += 1;
        return context;
      },
      timers: createFakeTimers(),
    });

    // WHEN start() runs (the gesture-driven path),
    engine.start(startInput());

    // THEN the context was created exactly once, resumed (the
    // gesture un-suspends it), and the transport is running:
    expect(factoryCalls).toBe(1);
    expect(context.resumeCalls).toBe(1);
    expect(engine.isRunning()).toBe(true);

    // WHEN start() runs a second time (a racing double gesture),
    engine.start(startInput());

    // THEN the context is reused, not recreated:
    expect(factoryCalls).toBe(1);
  });

  it('surfaces a missing WebAudio platform as a start failure', () => {
    // GIVEN an engine whose factory throws (no WebAudio):
    const engine = createPlaybackEngine({
      createAudioContext: () => {
        throw new Error('no WebAudio here');
      },
    });

    // WHEN start() runs,
    // THEN it throws (the controller keeps the transport stopped —
    // the UI never claims a playback that never began):
    expect(() => engine.start(startInput())).toThrow('no WebAudio here');
    expect(engine.isRunning()).toBe(false);
  });

  it('closes the audio context on dispose (no context leak across mounts)', () => {
    // GIVEN a factory spy and an engine that is playing:
    let factoryCalls = 0;
    const contexts: FakeAudioContext[] = [];
    const createAudioContext = () => {
      factoryCalls += 1;
      const context = new FakeAudioContext();
      contexts.push(context);
      return context;
    };
    const timers = createFakeTimers();
    const engine = createPlaybackEngine({ createAudioContext, timers });
    engine.start(startInput());

    // WHEN the engine is disposed (the editor route unmounts —
    // P4 review #2: Chrome caps LIVE contexts per page, so the
    // context must not outlive its mount),
    engine.dispose();

    // THEN its context was CLOSED exactly once and the transport
    // is stopped:
    expect(contexts[0].closeCalls).toBe(1);
    expect(contexts[0].state).toBe('closed');
    expect(engine.isRunning()).toBe(false);

    // WHEN a fresh engine takes over (the route remounts),
    const remounted = createPlaybackEngine({ createAudioContext, timers });
    remounted.start(startInput());

    // THEN it built its OWN context — the closed one is never
    // touched again (the factory ran again; the first context was
    // not closed twice):
    expect(factoryCalls).toBe(2);
    expect(contexts[0].closeCalls).toBe(1);
    expect(contexts[1].state).toBe('running');

    // WHEN the disposed engine is started AGAIN (a reuse path),
    engine.start(startInput());

    // THEN it rebuilt its own context and RE-RENDERED the voice
    // buffers into it — the cache died with the closed context, so
    // stale buffers must not ride the fresh one:
    expect(factoryCalls).toBe(3);
    expect(contexts[2].buffersCreated).toBeGreaterThan(0);
  });

  it('routes a rejected context resume through the start-failure channel', async () => {
    // GIVEN a suspended context whose resume() rejects (the
    // platform denies the un-suspend) and a failure recorder:
    const context = new FakeAudioContext();
    context.state = 'suspended';
    context.resumeRejects = true;
    const failures: string[] = [];
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers: createFakeTimers(),
      onStartError: (message) => failures.push(message),
    });

    // WHEN start() runs (the gesture path) and the rejection
    // settles (a microtask — resume() was called synchronously),
    engine.start(startInput());
    await Promise.resolve();

    // THEN the run stopped itself and the failure reached the
    // channel (P4 review #3 — the store must never claim playing
    // against a suspended clock):
    expect(failures).toEqual(['resume refused by the platform']);
    expect(engine.isRunning()).toBe(false);
  });

  it('rolls a failed bus construction back: start fails, the half-built context dies, the next start retries cleanly (review round #3)', () => {
    // GIVEN a context factory whose FIRST context refuses WaveShaper
    // construction (the bus half of the two-step init throws; the
    // retry gets a healthy context):
    let factoryCalls = 0;
    const contexts: FakeAudioContext[] = [];
    const engine = createPlaybackEngine({
      createAudioContext: () => {
        factoryCalls += 1;
        const context = new FakeAudioContext();
        contexts.push(context);
        if (factoryCalls === 1) {
          context.createWaveShaper = () => {
            throw new Error('WaveShaper denied by the platform');
          };
        }
        return context;
      },
      timers: createFakeTimers(),
    });

    // WHEN start() runs and the bus construction throws,
    // THEN start reports the failure (the transport stays stopped —
    // the same posture as a context-creation failure) and the
    // half-built context is rolled back: CLOSED (Chrome caps LIVE
    // contexts per page — it must not leak) instead of being
    // stranded as the engine's context:
    expect(() => engine.start(startInput())).toThrow(
      'WaveShaper denied by the platform',
    );
    expect(contexts[0].closeCalls).toBe(1);
    expect(engine.isRunning()).toBe(false);

    // WHEN start() runs again (the retry),
    engine.start(startInput());

    // THEN it built a FRESH context + bus cleanly — the old failure
    // mode (context live, masterBus null → every later start() dying
    // in requireMasterBus() with a misleading message, unrecoverable
    // until dispose) is gone:
    expect(factoryCalls).toBe(2);
    expect(contexts[1].closeCalls).toBe(0);
    expect(engine.isRunning()).toBe(true);
  });
});

describe('createPlaybackEngine — scheduling', () => {
  it('schedules voices at the exact fire times with per-note gain', () => {
    // GIVEN a fresh context at clock 0 and the fixture document:
    const context = new FakeAudioContext();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers: createFakeTimers(),
    });

    // WHEN the transport starts,
    engine.start(startInput());

    // THEN the events inside the first lookahead window fired at
    // their exact times (t=0: the guitar's first quarter + the
    // bass's whole note), each with its dynamics-derived gain
    // (absent dynamics → the model default code 2 → 0.82; no active
    // track → no boost, no duck):
    const firedAtZero = context.sources.filter((source) =>
      source.startTimes.includes(0),
    );
    expect(firedAtZero).toHaveLength(2);
    expect(firedAtZero.every((source) => source.connected)).toBe(true);
    for (const gain of voiceGainsOf(context)) {
      expect(gain.gain.value).toBeCloseTo(0.82, 10);
    }
    // The master bus rides at its documented gain (the engine owns
    // the bus level; the loudness decisions live per-voice):
    expect(masterGainOf(context)?.gain.value).toBe(MASTER_BUS_GAIN);
  });

  it('schedules metronome clicks alongside the notes', () => {
    // GIVEN the metronome ON:
    const context = new FakeAudioContext();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers: createFakeTimers(),
    });

    // WHEN the transport starts with the metronome ON,
    engine.start(
      startInput(buildFixtureDocument(), { metronomeEnabled: true }),
    );

    // THEN the accent click at t=0 joins the two t=0 notes — the
    // click voice's gain is unity (its level lives in the rendered
    // buffer) and the master bus rides at its documented gain:
    expect(context.sources.length).toBe(3);
    expect(context.sources[2]?.connectedGain?.gain.value).toBe(1);
    expect(masterGainOf(context)?.gain.value).toBe(MASTER_BUS_GAIN);
  });

  it('caches voice buffers per pitch (a repeated note re-renders nothing)', () => {
    // GIVEN two tracks playing the SAME pitch at the same onset
    // (identical tunings → identical MIDI):
    const document = buildSamePitchDocument();
    const context = new FakeAudioContext();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers: createFakeTimers(),
    });

    // WHEN the transport starts,
    engine.start(startInput(document));

    // THEN two voices fired (two sources) but the pluck buffer was
    // rendered ONCE (the cache key covers pitch × duration × rate):
    expect(context.sources).toHaveLength(2);
    expect(context.buffersCreated).toBe(1);

    // AND the render itself ran exactly ONCE — the second note hit
    // the cache BEFORE renderPluckedString evaluated (P4 review
    // sweep: render on miss only):
    expect(renderPluckedStringSpy).toHaveBeenCalledTimes(1);
  });

  it('caps polyphony — excess notes drop, clicks never do', () => {
    // GIVEN a document with 60 simultaneous notes (a custom 60-string
    // tuning, one shared onset) and the metronome ON:
    const strings = Array.from({ length: 60 }, (_unused, index) => 40 + index);
    const document = buildFixtureDocument({
      tracks: [
        {
          id: 'swarm',
          name: 'Swarm',
          instrument: {
            kind: 'fretted',
            instrumentId: 'guitar',
            tuning: { strings },
          },
          connected: true,
          measures: [
            {
              clef: 'tab',
              voices: [
                {
                  notes: Array.from({ length: 60 }, (_unused, string) => ({
                    string,
                    fret: 0,
                    duration: {
                      base: 'quarter' as const,
                      dots: 0 as const,
                      triplet: false,
                    },
                    onset: 0,
                    ...(string > 0 ? { chordMember: true } : {}),
                  })),
                },
              ],
            },
          ],
        },
      ],
    });
    const context = new FakeAudioContext();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers: createFakeTimers(),
    });

    // WHEN the transport starts,
    engine.start(startInput(document, { metronomeEnabled: true }));

    // THEN at most MAX_POLYPHONY notes fired — plus the accent click
    // (the metronome is the reference, never dropped):
    expect(context.sources.length).toBe(MAX_POLYPHONY + 1);
  });

  it('stops every live voice on stop()', () => {
    // GIVEN a running transport:
    const context = new FakeAudioContext();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers: createFakeTimers(),
    });
    engine.start(startInput());

    // WHEN the transport stops,
    engine.stop();

    // THEN every source was silenced at the current clock time and
    // the engine reports stopped:
    expect(context.sources.length).toBeGreaterThan(0);
    for (const source of context.sources) {
      expect(source.stopCalls).toEqual([context.currentTime]);
    }
    expect(engine.isRunning()).toBe(false);
  });
});

describe('createPlaybackEngine — the active-track loudness split (P4 follow-up: boost + duck)', () => {
  it('records the boost on the active track voices and the duck on the rest', () => {
    // GIVEN a fresh context at clock 0 and the fixture document
    // (g1 first in document order — the event sort is stable, so the
    // t=0 window fires the guitar's first quarter, then the bass's
    // whole note):
    const context = new FakeAudioContext();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers: createFakeTimers(),
    });

    // WHEN the transport starts with g1 ACTIVE,
    engine.start(startInput(buildFixtureDocument(), { activeTrackId: 'g1' }));

    // THEN the two t=0 voices carry their dynamics-derived gain
    // (absent dynamics → code 2 → 0.82) scaled by the split on
    // track identity (0.82 × 1.4 boost for the ACTIVE track, 0.82 ×
    // 0.8 duck for the audible non-active one). These are PRE-
    // LIMITER voice gains (1.148 / 0.656) — the master bus (0.85)
    // + limiter compress the split downstream; the post-limit
    // numbers are pinned in the buildSoftClipCurve pin:
    const [guitar, bass] = context.sources;
    expect(guitar?.connectedGain?.gain.value).toBeCloseTo(
      0.82 * ACTIVE_TRACK_GAIN_MULTIPLIER,
      10,
    );
    expect(bass?.connectedGain?.gain.value).toBeCloseTo(
      0.82 * INACTIVE_TRACK_DUCK_GAIN,
      10,
    );

    // WHEN the transport restarts with b1 ACTIVE (the selection
    // flipped),
    engine.start(startInput(buildFixtureDocument(), { activeTrackId: 'b1' }));

    // THEN the split followed the selection: the guitar voice is
    // DUCKED now, the bass voice takes the boost:
    const [guitarAgain, bassAgain] = context.sources.slice(2);
    expect(guitarAgain?.connectedGain?.gain.value).toBeCloseTo(
      0.82 * INACTIVE_TRACK_DUCK_GAIN,
      10,
    );
    expect(bassAgain?.connectedGain?.gain.value).toBeCloseTo(
      0.82 * ACTIVE_TRACK_GAIN_MULTIPLIER,
      10,
    );
  });

  it('a resync with a flipped active track boosts subsequent voices only', () => {
    // GIVEN a running transport with g1 ACTIVE at clock 0:
    const context = new FakeAudioContext();
    const timers = createFakeTimers();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers,
    });
    engine.start(startInput(buildFixtureDocument(), { activeTrackId: 'g1' }));
    const [guitarVoice, bassVoice] = context.sources;

    // WHEN the clock advances into the next window, committing the
    // guitar's 0.5 s quarter (fireAt 0.5 > clock — committed but NOT
    // yet fired) with g1's boost,
    context.currentTime = 0.45;
    timers.callbacks[timers.callbacks.length - 1]();
    const committed = context.sources[2];
    expect(committed?.startTimes).toEqual([0.5]);
    expect(committed?.connectedGain?.gain.value).toBeCloseTo(
      0.82 * ACTIVE_TRACK_GAIN_MULTIPLIER,
      10,
    );

    // WHEN the active track flips to b1 mid-play (the controller
    // resyncs keeping the music position),
    engine.resync(
      startInput(buildFixtureDocument(), { activeTrackId: 'b1' }),
      false,
    );

    // THEN the committed-but-unfired voice was silenced and the
    // replacement scheduler re-committed it under the NEW split (g1
    // is no longer active → it DUCKS):
    expect(committed?.stopCalls).toEqual([0.45]);
    const recommitted = context.sources[3];
    expect(recommitted?.startTimes).toEqual([0.5]);
    expect(recommitted?.connectedGain?.gain.value).toBeCloseTo(
      0.82 * INACTIVE_TRACK_DUCK_GAIN,
      10,
    );

    // AND the voices ALREADY sounding keep their gain — the split
    // is baked at schedule time, never a live fader:
    expect(guitarVoice?.stopCalls).toHaveLength(0);
    expect(guitarVoice?.connectedGain?.gain.value).toBeCloseTo(
      0.82 * ACTIVE_TRACK_GAIN_MULTIPLIER,
      10,
    );
    expect(bassVoice?.stopCalls).toHaveLength(0);
    expect(bassVoice?.connectedGain?.gain.value).toBeCloseTo(
      0.82 * INACTIVE_TRACK_DUCK_GAIN,
      10,
    );
  });

  it('keeps a muted ACTIVE track silent (the boost never gates, the duck never resurrects)', () => {
    // GIVEN g1 ACTIVE and MUTED:
    const context = new FakeAudioContext();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers: createFakeTimers(),
    });

    // WHEN the transport starts,
    engine.start(
      startInput(buildFixtureDocument(), {
        activeTrackId: 'g1',
        mutedTrackIds: new Set(['g1']),
      }),
    );

    // THEN only the bass voice sounds — DUCKED, not boosted (the
    // split applies AFTER the audibility decision; mute still
    // gates, and the surviving audible track ducks as non-active):
    expect(context.sources).toHaveLength(1);
    expect(context.sources[0]?.connectedGain?.gain.value).toBeCloseTo(
      0.82 * INACTIVE_TRACK_DUCK_GAIN,
      10,
    );
  });
});

describe('createPlaybackEngine — the master bus + soft limiter (owner: the mix must not clip at the destination)', () => {
  it('routes every voice through master → limiter → destination (nothing connects to the destination directly)', () => {
    // GIVEN a fresh context and the fixture document:
    const context = new FakeAudioContext();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers: createFakeTimers(),
    });

    // WHEN the transport starts,
    engine.start(startInput(buildFixtureDocument(), { activeTrackId: 'g1' }));

    // THEN the limiter is installed exactly once and feeds the
    // destination (the limiter sits BETWEEN master and destination):
    expect(context.waveShapers).toHaveLength(1);
    const limiter = context.waveShapers[0];
    expect(limiter?.connectedTo).toEqual([context.destination]);

    // AND the master bus feeds the limiter:
    const master = masterGainOf(context);
    expect(master?.connectedTo).toContain(limiter);

    // AND every voice's gain node feeds the master bus — no voice
    // touches the destination directly (the old topology summed
    // every track AT the destination, which hard-clipped there):
    expect(context.sources.length).toBeGreaterThan(0);
    for (const source of context.sources) {
      expect(source.connectedGain?.connectedTo).toContain(master);
      expect(source.connectedGain?.connectedTo).not.toContain(
        context.destination,
      );
    }

    // AND nothing but the limiter reaches the destination:
    const gainsTouchingDestination = context.gains.filter((gain) =>
      gain.connectedTo.includes(context.destination),
    );
    expect(gainsTouchingDestination).toHaveLength(0);
  });

  it('pins the master bus gain constant at the documented 0.85 headroom ride (review round #4)', () => {
    // GIVEN the master bus constant:
    // THEN it is exactly the documented 0.85 ≈ −1.4 dB headroom
    // ride (20·log10(0.85) ≈ −1.41) — NOT unity: the typical active
    // voice (1.148 pre-limit) sits above full-scale, and the ride
    // brings it back inside the smooth knee (0.976). The arithmetic
    // lives in the constant's comment; the post-limit separation
    // pin recomputes at this value:
    expect(MASTER_BUS_GAIN).toBe(0.85);
  });

  it('resets the master bus to the documented headroom ride on every run (the engine owns the bus level)', () => {
    // GIVEN a started run:
    const context = new FakeAudioContext();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers: createFakeTimers(),
    });
    engine.start(startInput());
    const master = masterGainOf(context);
    expect(master?.gain.value).toBe(MASTER_BUS_GAIN);

    // WHEN a foreign write dirties the bus level (the bus is the
    // engine's seam, not a UI fader),
    if (master !== undefined) {
      master.gain.value = 0.25;
    }

    // THEN the next start() resets it to MASTER_BUS_GAIN (the
    // documented 0.85 ≈ −1.4 dB headroom ride — NOT unity):
    engine.start(startInput());
    expect(master?.gain.value).toBe(MASTER_BUS_GAIN);
  });

  it('tears the master chain down before closing the context on dispose', () => {
    // GIVEN a running engine:
    const context = new FakeAudioContext();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers: createFakeTimers(),
    });
    engine.start(startInput());
    const master = masterGainOf(context);
    const limiter = context.waveShapers[0];

    // WHEN the engine is disposed,
    engine.dispose();

    // THEN the master chain was disconnected WITH the context (the
    // limiter must not stay wired to a closed destination), and the
    // context still closed exactly once:
    expect(master?.disconnected).toBe(true);
    expect(limiter?.disconnected).toBe(true);
    expect(context.closeCalls).toBe(1);
  });

  it('installs the tanh curve at the documented ceiling with 4x oversampling', () => {
    // GIVEN a fresh context:
    const context = new FakeAudioContext();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers: createFakeTimers(),
    });

    // WHEN the transport starts,
    engine.start(startInput());

    // THEN the installed limiter carries the documented curve +
    // oversampling (the nonlinearity would alias at 'none'):
    const limiter = context.waveShapers[0];
    expect(limiter?.oversample).toBe('4x');
    expect(limiter?.curve).toHaveLength(SOFT_CLIP_CURVE_SAMPLES);
    // (float32 storage: the endpoints land AT the ceiling within
    // float32 precision, not at float64 exactness)
    expect(limiter?.curve?.[0]).toBeCloseTo(-SOFT_CLIP_CEILING, 6);
    expect(limiter?.curve?.[SOFT_CLIP_CURVE_SAMPLES - 1]).toBeCloseTo(
      SOFT_CLIP_CEILING,
      6,
    );
  });
});

describe('buildSoftClipCurve — the tanh soft-clip curve (why tanh)', () => {
  it('lands its endpoints at the ceiling and never exceeds it', () => {
    // GIVEN the default curve:
    const curve = buildSoftClipCurve();

    // THEN the endpoints are exactly ±ceiling (WebAudio clamps
    // out-of-range inputs to them — the 2.8 pre-limiter rail
    // (× 0.85 master ride = 2.38) sticks at the endpoint, no
    // explosion) and no sample crosses the ceiling:
    expect(curve).toHaveLength(SOFT_CLIP_CURVE_SAMPLES);
    expect(curve[0]).toBeCloseTo(-SOFT_CLIP_CEILING, 6);
    expect(curve[curve.length - 1]).toBeCloseTo(SOFT_CLIP_CEILING, 6);
    for (const value of curve) {
      expect(Math.abs(value)).toBeLessThanOrEqual(SOFT_CLIP_CEILING);
    }
  });

  it('is odd-symmetric and strictly monotonic (a clipper, not a filter)', () => {
    // GIVEN the default curve:
    const curve = buildSoftClipCurve();

    // THEN it mirrors around the origin (no DC shift) and never
    // runs backwards (tanh's derivative is never zero):
    for (let i = 0; i < curve.length; i += 1) {
      expect(curve[i]).toBeCloseTo(-curve[curve.length - 1 - i], 6);
      if (i > 0) {
        expect(curve[i]).toBeGreaterThan(curve[i - 1]);
      }
    }
  });

  it('compresses toward the edges — the smooth knee, not a hard clip', () => {
    // GIVEN the default curve:
    const curve = buildSoftClipCurve();
    const slopeAt = (index: number) => curve[index + 1] - curve[index];

    // THEN the slope at the edges is well below the slope near
    // unity (gain falls as level rises — saturation, the smooth
    // knee) and no sample pair jumps (a hard clip's step would show
    // here as a discontinuity):
    const midSlope = slopeAt(Math.floor(curve.length / 2) - 1);
    const edgeSlope = slopeAt(0);
    expect(edgeSlope).toBeLessThan(midSlope / 2);
    for (let i = 0; i < curve.length - 1; i += 1) {
      expect(curve[i + 1] - curve[i]).toBeGreaterThan(0);
    }
  });

  it('compresses the boost/duck separation at the feature operating levels — the post-limit truth pin (review round #1)', () => {
    // GIVEN the two TYPICAL operating levels — the active voice at
    // 0.82 × 1.4 = 1.148 and the ducked voice at 0.82 × 0.8 = 0.656
    // — riding the 0.85 master bus into the built curve (WebAudio
    // semantics: out-of-range inputs clamp to the endpoints,
    // in-range inputs interpolate the samples):
    const curve = buildSoftClipCurve();
    const typicalActivePreLimit = 0.82 * ACTIVE_TRACK_GAIN_MULTIPLIER;
    const typicalDuckedPreLimit = 0.82 * INACTIVE_TRACK_DUCK_GAIN;
    const postLimitOf = (preLimit: number) =>
      applyCurveAt(curve, preLimit * MASTER_BUS_GAIN);

    // WHEN both levels pass the limiter,
    const active = postLimitOf(typicalActivePreLimit); // 1.148 × 0.85 = 0.976
    const ducked = postLimitOf(typicalDuckedPreLimit); // 0.656 × 0.85 = 0.558

    // THEN the post-limit outputs are the compressed truth:
    expect(active).toBeCloseTo(0.9371, 4);
    expect(ducked).toBeCloseTo(0.6314, 4);

    // AND the post-limit separation is ≈ +3.4 dB — black and white,
    // NOT the +4.86 dB PRE-LIMITER bound (the knee compresses the
    // split at exactly these levels):
    const separationDb = 20 * Math.log10(active / ducked);
    expect(separationDb).toBeCloseTo(3.4, 1);
    expect(separationDb).toBeLessThan(4.86);

    // AND the WHY behind the 0.85 headroom ride, pinned: at UNITY
    // master the typical active voice (1.148) is ABOVE full-scale
    // pre-limit — WebAudio clamps it to the 0.95 endpoint (flat
    // top = odd harmonics on exactly the lead track) while the
    // ducked 0.656 rides the smooth knee to ≈ 0.718, collapsing the
    // separation to ≈ +2.43 dB:
    const unityActive = applyCurveAt(curve, typicalActivePreLimit);
    const unityDucked = applyCurveAt(curve, typicalDuckedPreLimit);
    expect(unityActive).toBeCloseTo(SOFT_CLIP_CEILING, 6);
    expect(unityDucked).toBeCloseTo(0.718, 3);
    expect(20 * Math.log10(unityActive / unityDucked)).toBeCloseTo(2.43, 2);
  });

  it('rejects a curve too small to describe a slope', () => {
    // GIVEN a sample count below the minimum (a curve needs two
    // distinct points),
    // THEN the builder refuses it with a RangeError (not a silent
    // degenerate curve):
    expect(() => buildSoftClipCurve(1)).toThrow(RangeError);
  });
});

describe('createPlaybackEngine — resync and end-of-timeline', () => {
  it('keeps voices ringing across a resync and re-anchors the pass', () => {
    // GIVEN a running transport at clock 0:
    const context = new FakeAudioContext();
    const timers = createFakeTimers();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers,
    });
    engine.start(startInput());
    const sourcesBefore = context.sources.length;

    // WHEN the document changes mid-play (a tempo edit) and the
    // engine resyncs keeping the music position,
    context.currentTime = 0.3;
    engine.resync(startInput(), false);

    // THEN no voice was silenced (the mix continues) and the
    // scheduler re-anchored at the playhead (0.3 s): the next
    // window schedules the 0.5 s event at 0.5 — exact, not relative:
    expect(context.sources.length).toBeGreaterThanOrEqual(sourcesBefore);
    for (const source of context.sources.slice(0, sourcesBefore)) {
      expect(source.stopCalls).toHaveLength(0);
    }
    context.currentTime = 0.45;
    timers.callbacks[timers.callbacks.length - 1]();
    const firedAfterResync = context.sources.filter((source) =>
      source.startTimes.includes(0.5),
    );
    expect(firedAfterResync.length).toBeGreaterThan(0);
  });

  it('resync inside the lookahead window fires a committed note EXACTLY once', () => {
    // GIVEN a running transport at clock 0 (the fixture song's
    // guitar notes sit 0.5 s apart; the lookahead is 0.12 s):
    const context = new FakeAudioContext();
    const timers = createFakeTimers();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers,
    });
    engine.start(startInput());

    // WHEN the clock sits at onset − lookahead/2 — inside the
    // horizon, so the next tick COMMITs the 0.5 s note as a future
    // source — and the document resyncs keeping the playhead,
    const onsetSec = 0.5;
    context.currentTime = onsetSec - DEFAULT_LOOKAHEAD_SEC / 2;
    timers.callbacks[timers.callbacks.length - 1]();
    engine.resync(startInput(), false);

    // THEN the note fires EXACTLY once (P4 review #1): the old
    // committed voice was silenced before its fire time, and the
    // replacement scheduler's voice is the one that sounds. (Before
    // the fix both stayed alive → the same audio-clock instant
    // fired twice: the +6 dB pop.)
    const soundingAtOnset = context.sources.filter(
      (source) =>
        source.startTimes.includes(onsetSec) &&
        !source.stopCalls.some((stopAt) => stopAt < onsetSec),
    );
    expect(soundingAtOnset).toHaveLength(1);
  });

  it('reports the timeline end once and stops running', () => {
    // GIVEN a one-measure document (2 s at 120 BPM):
    const document = buildFixtureDocument({
      tracks: buildFixtureDocument()
        .tracks.slice(0, 1)
        .map((track) => ({
          ...track,
          measures: track.measures.slice(0, 1),
        })),
    });
    const context = new FakeAudioContext();
    const timers = createFakeTimers();
    let ended = 0;
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers,
      onTimelineEnd: () => {
        ended += 1;
      },
    });
    engine.start(startInput(document));

    // WHEN the clock crosses the end's lookahead window,
    context.currentTime = 1.95;
    timers.callbacks[timers.callbacks.length - 1]();

    // THEN the end reported exactly once and the engine is stopped:
    expect(ended).toBe(1);
    expect(engine.isRunning()).toBe(false);
  });
});

describe('createPlaybackEngine — the transport start position (P4 follow-up)', () => {
  it('anchors the pass at startAtSec: the selected note fires immediately, earlier notes are skipped', () => {
    // GIVEN a fresh context at clock 0 and the fixture document,
    // with the transport anchored at 4.5 s (m2's quarter — onset 4
    // slots; the measure starts at 4 s):
    const context = new FakeAudioContext();
    const timers = createFakeTimers();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers,
    });
    engine.start(startInput(buildFixtureDocument(), { startAtSec: 4.5 }));

    // THEN exactly one voice fired — the selected note, NOW (audio
    // time 0: its timeline position IS the anchor) — and every
    // earlier note (t = 0 … 4.0 s) was skipped:
    expect(context.sources).toHaveLength(1);
    expect(context.sources[0].startTimes).toEqual([0]);
    expect(engine.playheadSec()).toBeCloseTo(4.5, 10);

    // WHEN the clock advances into the next window,
    context.currentTime = 1.9;
    timers.callbacks[timers.callbacks.length - 1]();

    // THEN the following events fire RELATIVE to the anchor
    // (timeline 6.0 / 6.25 / 6.5 s → audio 1.5 / 1.75 / 2.0 s) —
    // the anchor is a position on the timeline, not a renumbering
    // of it:
    expect(context.sources.map((source) => source.startTimes[0])).toEqual([
      0, 1.5, 1.75, 2,
    ]);
  });

  it('an anchored start keeps the metronome phase (first click is the next beat at/after the anchor)', () => {
    // GIVEN the fixture document with the metronome ON and the
    // transport anchored at 4.6 s (OFF the click grid — clicks ride
    // the eighth grid, so the next click is timeline 5.0):
    const context = new FakeAudioContext();
    const timers = createFakeTimers();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers,
    });
    engine.start(
      startInput(buildFixtureDocument(), {
        startAtSec: 4.6,
        metronomeEnabled: true,
      }),
    );

    // THEN the anchored pass opens with the note BEFORE the anchor
    // skipped: the first sound is the metronome's next grid click
    // (timeline 5.0 → audio 0.4), then the next click (5.5 → 0.9)
    // and the next note (6.0 → 1.4) — the click phase survives the
    // anchor, it is not re-based on it (review pin):
    expect(context.sources).toHaveLength(0);
    context.currentTime = 0.4;
    timers.callbacks[timers.callbacks.length - 1]();
    // (rounded: the anchor's float subtraction leaves dust)
    const at = (sources: typeof context.sources) =>
      sources.map((source) => Math.round(source.startTimes[0] * 1e6) / 1e6);
    expect(at(context.sources)).toEqual([0.4]);
    context.currentTime = 1.5;
    timers.callbacks[timers.callbacks.length - 1]();
    // (the 6.0 beat click lands WITH the 6.0 note — the click grid
    // is untouched by the anchor, both fire at 1.4):
    expect(at(context.sources)).toEqual([0.4, 0.9, 1.4, 1.4]);
  });

  it('startAtSec 0 behaves like a plain start (no selection → 0)', () => {
    // GIVEN the fixture document and an explicit 0 s anchor (the
    // no-selection start position):
    const context = new FakeAudioContext();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers: createFakeTimers(),
    });
    engine.start(startInput(buildFixtureDocument(), { startAtSec: 0 }));

    // THEN the t=0 window fires exactly like a plain start (the
    // guitar's first quarter + the bass's whole note) and the
    // playhead reads the transport start:
    expect(context.sources).toHaveLength(2);
    expect(
      context.sources.every((source) => source.startTimes.includes(0)),
    ).toBe(true);
    expect(engine.playheadSec()).toBeCloseTo(0, 10);
  });
});

describe('createPlaybackEngine — the playhead accessor (P4.2)', () => {
  it('reports null with no run active and the scheduler clock while running', () => {
    // GIVEN an engine that never started:
    const context = new FakeAudioContext();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers: createFakeTimers(),
    });

    // WHEN the position is read before any start,
    // THEN there is none (no run, no clock position — the overlay's
    // stopped-state contract):
    expect(engine.playheadSec()).toBeNull();

    // GIVEN a started run on the fake audio clock,
    engine.start(startInput());
    context.currentTime = 1.5;

    // WHEN the position is read mid-pass,
    // THEN it reports the scheduler's timeline position (the playhead
    // overlay's per-frame source — the clock is the truth):
    expect(engine.playheadSec()).toBeCloseTo(1.5);

    // WHEN the transport stops,
    engine.stop();

    // THEN the clock reports no position again:
    expect(engine.playheadSec()).toBeNull();
  });

  it('reports null the moment the timeline end retires the run', () => {
    // GIVEN a one-measure document (2 s at 120 BPM) mid-pass:
    const document = buildFixtureDocument({
      tracks: buildFixtureDocument()
        .tracks.slice(0, 1)
        .map((track) => ({
          ...track,
          measures: track.measures.slice(0, 1),
        })),
    });
    const context = new FakeAudioContext();
    const timers = createFakeTimers();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers,
    });
    engine.start(startInput(document));

    // WHEN the clock crosses the end and the timer tick retires the
    // run (the scheduler stopped itself before reporting the end),
    context.currentTime = 1.95;
    timers.callbacks[timers.callbacks.length - 1]();

    // THEN the playhead reports no position — a finished pass is not
    // a position (the overlay hides with the transport flip):
    expect(engine.isRunning()).toBe(false);
    expect(engine.playheadSec()).toBeNull();
  });
});

/**
 * P5.13 engine pins (06 §P5.13): the resolved per-instrument voice
 * rides the event into the renderer, and the buffer cache keys on the
 * voice parameters (not just the pitch) — two tracks on the same pitch
 * with different instruments are different buffers.
 */
describe('createPlaybackEngine — P5.13 per-instrument voices', () => {
  /** Two tracks, IDENTICAL tuning + notes, DIFFERENT instrument ids —
   *  the same MIDI but different synth profiles. */
  function buildSamePitchDifferentProfileDocument(): TabDocument {
    function trackOf(id: string, instrumentId: string): Track {
      return {
        id,
        name: id.toUpperCase(),
        instrument: {
          kind: 'fretted',
          instrumentId,
          tuning: { strings: [40, 45, 50, 55, 59, 64] },
        },
        connected: true,
        measures: [
          {
            clef: 'tab',
            voices: [
              {
                notes: [
                  {
                    string: 2,
                    fret: 5, // 50 + 5 = MIDI 55 on both tracks
                    duration: { base: 'quarter', dots: 0, triplet: false },
                    onset: 0,
                  },
                ],
              },
            ],
          },
        ],
      };
    }
    return buildFixtureDocument({
      tracks: [trackOf('a', 'guitar'), trackOf('b', 'dobro')],
    });
  }

  it('feeds the resolved voice of the event into the renderer', () => {
    // GIVEN the fixture document (guitar + bass tracks):
    const context = new FakeAudioContext();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers: createFakeTimers(),
    });

    // WHEN the transport starts,
    engine.start(startInput());

    // THEN every pluck render received a voice whose profileId matches
    // the track's instrument (the timeline resolved it; the engine
    // passes it through untouched):
    const pluckCalls = renderPluckedStringSpy.mock.calls
      .map(([spec]) => spec)
      .filter((spec) => spec.voice !== undefined);
    expect(pluckCalls.length).toBeGreaterThan(0);
    const profileIds = new Set(pluckCalls.map((spec) => spec.voice?.profileId));
    expect(profileIds.has('guitar')).toBe(true);
    expect(profileIds.has('bass')).toBe(true);
  });

  it('keys the buffer cache on the voice, not just the pitch — same MIDI + different instrument = TWO buffers', () => {
    // GIVEN two tracks on the SAME pitch (MIDI 55) with different
    // instrument ids (guitar vs dobro → different profiles):
    const document = buildSamePitchDifferentProfileDocument();
    const context = new FakeAudioContext();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers: createFakeTimers(),
    });

    // WHEN the transport starts,
    engine.start(startInput(document));

    // THEN both voices fired, but the cache did NOT collapse them —
    // the voice parameters are part of the key, so each instrument's
    // timbre rendered its own buffer:
    expect(context.sources).toHaveLength(2);
    expect(context.buffersCreated).toBe(2);
    expect(renderPluckedStringSpy).toHaveBeenCalledTimes(2);
  });

  it('still collapses identical pitch + identical voice to ONE buffer', () => {
    // GIVEN the same-pitch SAME-profile document (the pre-P5.13 case):
    const document = buildSamePitchDocument();
    const context = new FakeAudioContext();
    const engine = createPlaybackEngine({
      createAudioContext: () => context,
      timers: createFakeTimers(),
    });

    // WHEN the transport starts,
    engine.start(startInput(document));

    // THEN the cache still hits (two voices, one buffer, one render —
    // the voice-in-key change did not break the common case):
    expect(context.sources).toHaveLength(2);
    expect(context.buffersCreated).toBe(1);
    expect(renderPluckedStringSpy).toHaveBeenCalledTimes(1);
  });
});
