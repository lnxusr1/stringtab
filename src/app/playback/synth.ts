/**
 * Karplus-Strong plucked-string synth (P4.1; FR-6.1).
 *
 * Pure DSP — no WebAudio, no DOM: `renderPluckedString` fills a
 * Float32Array and is fully deterministic (seeded PRNG, no
 * Math.random), which is what makes the "non-silent deterministic
 * buffer" unit pin possible in the node test environment. The engine
 * feeds the result into a real AudioBuffer.
 *
 * Algorithm (the classic plucked-string model): a delay line of N =
 * sampleRate/frequency samples is filled with seeded noise (the
 * "pluck"); every output sample replaces the line head with the
 * damped average of two consecutive line samples — a one-pole lowpass
 * in the feedback path that mimics string loss. High partials decay
 * faster than the fundamental, which is exactly why the timbre reads
 * as a plucked fretted string (the owner-delegated recommendation:
 * no external audio assets — PWA offline-safe).
 *
 * P5.13 VOICE PARAMETERS (instrumentProfiles.ts): the spec carries an
 * optional resolved voice — the track instrument's profile folded
 * with the note's context. Four knobs, each measured to do ONE job
 * (the exploration that picked them is recorded in the lane report):
 *  - loopDamping: the decay length (per-loop retention; the classic
 *    0.9932 anchor is the default);
 *  - burstSmooth: one-pole smoothing of the NOISE BURST — the
 *    excitation's spectral tilt (0 = white/bright, higher = darker).
 *    Measured decoupled from decay: the burst shapes WHAT rings, the
 *    damping shapes HOW LONG. (The feedback weight was the tempting
 *    alternative and was REJECTED empirically: w > 0.5 stops the
 *    averaging from converging noise into a tone — the voice turns
 *    into repeating noise, not a brighter string.)
 *  - bodyResonance(Hz): a gentle 2-pole peak in the output path —
 *    the instrument's body/head coloration at a FIXED frequency (the
 *    honest Helmholtz-style model: low notes get the body, high
 *    notes don't). Pole radius = amount × BODY_RESONANCE_POLE_MAX,
 *    so the peak gain stays ≈ 1/(1-r)² ≤ ~3.3× — coloration, not
 *    a boost pedal.
 *  - attackSec: a raised-cosine ramp-IN (the fiddle's bowed-attack
 *    approximation; 0 = the instant pluck transient).
 * The classic default path is UNTOUCHED: a spec without a voice
 * renders byte-identically to the pre-P5.13 output (pinned).
 *
 * Judgment calls (05 pins none):
 *  - Per-loop damping is frequency-INDEPENDENT, so the decay TIME
 *    scales as 1/frequency — bright notes ring shorter than bass
 *    notes, which is physically plausible for plucked strings.
 *  - Output is peak-normalized to PLUCK_PEAK: KS output level varies
 *    with N, and normalization keeps polyphonic mixes balanced and
 *    the determinism pin tight.
 *  - The seed derives from the frequency: the same pitch always
 *    sounds identical (determinism), different pitches get different
 *    noise (no mechanical repetition between strings).
 *  - The last END_FADE_SEC ramp to zero kills the buffer-end click.
 */

import { DEFAULT_TEF_DYNAMICS } from '../../core/model/duration';
import type { PlaybackVoiceParams } from './types';

/** MIDI note number of A4 (the tuning reference). */
const MIDI_A4 = 69;
const A4_HZ = 440;

/** Peak amplitude of a normalized pluck (headroom under the mix). */
export const PLUCK_PEAK = 0.8;

/** Final ramp length (s) — silence at buffer end, no click. */
const END_FADE_SEC = 0.01;

/** Per-loop amplitude retention. Decay time ≈ 1/(f × (1-d)): at
 *  d=0.9932 an A3 (220 Hz) pluck loses ~95% of its amplitude in ~2 s
 *  while an E6 pluck rings ~4× shorter — the plausible direction. */
const LOOP_DAMPING = 0.9932;

/** Body-resonance pole-radius ceiling: amount (0..1) × this = the
 *  resonator's pole radius. 0.45 caps the peak gain at ≈ 1/(1-r)²
 *  ≈ 3.3× — the body colors the spectrum, it never dominates it
 *  (measured: r=0.45 steady-state peak ≈ 3.3; r ≥ 0.8 runs away). */
const BODY_RESONANCE_POLE_MAX = 0.45;

/** Voice-parameter validation rails (exported so the profile table
 *  and its tests can pin consistency against the renderer — the
 *  profiles clamp inside these, the renderer rejects outside them). */
export const VOICE_BURST_SMOOTH_MAX = 0.95;
export const VOICE_BODY_RESONANCE_MAX = 1;
/** ±1 octave: beyond that the "detune" is a pitch change, not a
 *  shimmer (the profile table stays ≤ 50 cents — the paired-course
 *  bound lives in instrumentProfiles.ts). */
export const VOICE_DETUNE_CENTS_MAX = 1200;

/** MIDI note number → frequency in Hz (A4 = MIDI 69 = 440 Hz).
 *
 * @throws RangeError outside integer 0..127 (the model's MIDI range —
 *  same contract as core/model/pitch.ts).
 */
export function midiToFrequency(midi: number): number {
  if (!Number.isInteger(midi) || midi < 0 || midi > 127) {
    throw new RangeError(
      `midiToFrequency: ${midi} is not an integer MIDI note in 0..127`,
    );
  }
  return A4_HZ * Math.pow(2, (midi - MIDI_A4) / 12);
}

/** mulberry32 — tiny, fast, fully deterministic PRNG (the seed makes
 *  the noise burst reproducible; Math.random would poison the
 *  determinism pin). */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PluckedStringSpec {
  readonly frequencyHz: number;
  readonly sampleRate: number;
  /** Render length in seconds. */
  readonly durationSec: number;
  /** Noise-burst seed; default derives from the frequency (same pitch
   *  → same pluck, always). */
  readonly seed?: number;
  /** Resolved per-instrument voice (P5.13); absent = the classic
   *  defaults (this module's anchor constants), byte-identical to
   *  the pre-P5.13 render. */
  readonly voice?: PlaybackVoiceParams;
}

/** Validate the resolved voice parameters against this renderer's
 *  rails (the profile table clamps inside them; anything outside is
 *  a programming error — playback drops nothing over them, so they
 *  throw like the base spec does). */
function validateVoiceParams(
  voice: PlaybackVoiceParams,
  sampleRate: number,
  durationSec: number,
): void {
  const {
    loopDamping,
    burstSmooth,
    attackSec,
    bodyResonanceHz,
    bodyResonance,
    frequencyDetuneCents,
  } = voice;
  if (!Number.isFinite(loopDamping) || loopDamping <= 0 || loopDamping >= 1) {
    throw new RangeError(
      `voice.loopDamping ${loopDamping} outside (0, 1) — a non-decaying or dead string`,
    );
  }
  if (
    !Number.isFinite(burstSmooth) ||
    burstSmooth < 0 ||
    burstSmooth > VOICE_BURST_SMOOTH_MAX
  ) {
    throw new RangeError(
      `voice.burstSmooth ${burstSmooth} outside [0, ${VOICE_BURST_SMOOTH_MAX}]`,
    );
  }
  if (
    !Number.isFinite(attackSec) ||
    attackSec < 0 ||
    attackSec >= durationSec
  ) {
    throw new RangeError(
      `voice.attackSec ${attackSec} outside [0, ${durationSec}) — the attack cannot outlast the note`,
    );
  }
  if (
    !Number.isFinite(bodyResonanceHz) ||
    bodyResonanceHz <= 0 ||
    bodyResonanceHz >= sampleRate / 2
  ) {
    throw new RangeError(
      `voice.bodyResonanceHz ${bodyResonanceHz} outside (0, ${sampleRate / 2}) Nyquist`,
    );
  }
  if (
    !Number.isFinite(bodyResonance) ||
    bodyResonance < 0 ||
    bodyResonance > VOICE_BODY_RESONANCE_MAX
  ) {
    throw new RangeError(
      `voice.bodyResonance ${bodyResonance} outside [0, ${VOICE_BODY_RESONANCE_MAX}]`,
    );
  }
  if (
    !Number.isFinite(frequencyDetuneCents) ||
    Math.abs(frequencyDetuneCents) > VOICE_DETUNE_CENTS_MAX
  ) {
    throw new RangeError(
      `voice.frequencyDetuneCents ${frequencyDetuneCents} outside ±${VOICE_DETUNE_CENTS_MAX} cents`,
    );
  }
}

/**
 * Render one Karplus-Strong plucked-string voice.
 *
 * @throws RangeError on a non-positive frequency/sampleRate/duration
 *   or a non-finite frequency.
 */
export function renderPluckedString(spec: PluckedStringSpec): Float32Array {
  const { frequencyHz: baseFrequencyHz, sampleRate, durationSec } = spec;
  if (
    !Number.isFinite(baseFrequencyHz) ||
    baseFrequencyHz <= 0 ||
    !Number.isInteger(sampleRate) ||
    sampleRate <= 0 ||
    !Number.isFinite(durationSec) ||
    durationSec <= 0
  ) {
    throw new RangeError(
      `renderPluckedString: invalid spec ${JSON.stringify(spec)}`,
    );
  }
  const voice = spec.voice;
  if (voice !== undefined) {
    validateVoiceParams(voice, sampleRate, durationSec);
  }
  const loopDamping = voice?.loopDamping ?? LOOP_DAMPING;
  const burstSmooth = voice?.burstSmooth ?? 0;
  const attackSec = voice?.attackSec ?? 0;
  const bodyResonance = voice?.bodyResonance ?? 0;
  const bodyResonanceHz = voice?.bodyResonanceHz ?? 0;
  // The paired-course detune shifts the RENDERED frequency (and the
  // derived seed — the two strings of a course are separate strings
  // with separate plucks). 0 cents = the classic path exactly.
  const detuneCents = voice?.frequencyDetuneCents ?? 0;
  const frequencyHz =
    detuneCents === 0
      ? baseFrequencyHz
      : baseFrequencyHz * Math.pow(2, detuneCents / 1200);

  const sampleCount = Math.max(2, Math.round(durationSec * sampleRate));
  const lineLength = Math.min(
    Math.max(2, Math.round(sampleRate / frequencyHz)),
    sampleCount,
  );
  const seed = spec.seed ?? Math.round(frequencyHz * 1000);
  const random = mulberry32(seed);

  // The pluck: seeded noise in the delay line, ±1. The burst tilt
  // (burstSmooth > 0) runs a one-pole over the noise — a darker
  // excitation for the round instruments; 0 keeps the white burst
  // byte-identical to the classic fill.
  const line = new Float32Array(lineLength);
  let previousNoise = 0;
  for (let i = 0; i < lineLength; i += 1) {
    const raw = random() * 2 - 1;
    line[i] =
      burstSmooth > 0
        ? (1 - burstSmooth) * raw + burstSmooth * previousNoise
        : raw;
    previousNoise = line[i];
  }

  const output = new Float32Array(sampleCount);
  let head = 0;
  for (let i = 0; i < sampleCount; i += 1) {
    const current = line[head];
    const next = line[(head + 1) % lineLength];
    const value = 0.5 * (current + next) * loopDamping;
    line[head] = value;
    output[i] = value;
    head = (head + 1) % lineLength;
  }

  // The body resonance: a 2-pole resonator at the profile's fixed
  // frequency (the instrument's body/head coloration). Skipped
  // entirely at amount 0 — the classic path pays nothing for it.
  if (bodyResonance > 0) {
    const poleRadius = bodyResonance * BODY_RESONANCE_POLE_MAX;
    const theta = (2 * Math.PI * bodyResonanceHz) / sampleRate;
    const p1 = 2 * poleRadius * Math.cos(theta);
    const p2 = -poleRadius * poleRadius;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < sampleCount; i += 1) {
      const value = output[i] + p1 * y1 + p2 * y2;
      y2 = y1;
      y1 = value;
      output[i] = value;
    }
  }

  // The attack ramp (raised cosine: 0 → 1 over the window). BEFORE
  // normalization so a slow attack reshapes the transient without
  // dropping the voice's level — the fiddle swells INTO the pluck
  // instead of starting as one.
  if (attackSec > 0) {
    const attackSamples = Math.min(
      Math.round(attackSec * sampleRate),
      sampleCount,
    );
    for (let i = 0; i < attackSamples; i += 1) {
      const envelope = 0.5 * (1 - Math.cos((Math.PI * i) / attackSamples));
      output[i] *= envelope;
    }
  }

  // Peak-normalize (KS level varies with the delay-line length) and
  // ramp the tail out so the buffer never ends mid-swing.
  let peak = 0;
  for (let i = 0; i < sampleCount; i += 1) {
    const magnitude = Math.abs(output[i]);
    if (magnitude > peak) {
      peak = magnitude;
    }
  }
  const scale = peak > 0 ? PLUCK_PEAK / peak : 0;
  const fadeSamples = Math.min(
    Math.round(END_FADE_SEC * sampleRate),
    sampleCount,
  );
  for (let i = 0; i < sampleCount; i += 1) {
    let sample = output[i] * scale;
    const fromEnd = sampleCount - i;
    if (fromEnd <= fadeSamples) {
      sample *= fromEnd / fadeSamples;
    }
    output[i] = sample;
  }
  return output;
}

/**
 * Post-fader gain for a note's TEF dynamics code (0=fff .. 7=ppp);
 * absent dynamics take the model's default (DEFAULT_TEF_DYNAMICS).
 * Judgment call — 05 pins no velocity curve; a linear ramp across
 * the eight codes keeps the mix expressive without a mixer.
 */
export function playbackGainForDynamics(dynamics: number | undefined): number {
  const code = dynamics ?? DEFAULT_TEF_DYNAMICS;
  if (!Number.isInteger(code) || code < 0 || code > 7) {
    return playbackGainForDynamics(undefined);
  }
  return 1 - code * 0.09;
}
