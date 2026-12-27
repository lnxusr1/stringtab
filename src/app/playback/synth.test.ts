/**
 * Synth smoke pins (P4.1 exit criteria: "synth smoke (non-silent
 * deterministic buffer)").
 *
 * The Karplus-Strong render is pure DSP — these pins run headlessly
 * in the node environment: non-silence, determinism (same input →
 * byte-identical buffer), decay, peak normalization, and a Goertzel
 * pitch check that the pluck actually rings at its fundamental.
 */

import { describe, expect, it } from 'vitest';
import {
  playbackGainForDynamics,
  midiToFrequency,
  PLUCK_PEAK,
  renderPluckedString,
  VOICE_BODY_RESONANCE_MAX,
  VOICE_BURST_SMOOTH_MAX,
  VOICE_DETUNE_CENTS_MAX,
} from './synth';
import type { PlaybackVoiceParams } from './types';

const SAMPLE_RATE = 44100;

function rms(samples: Float32Array, from = 0, to = samples.length): number {
  let sum = 0;
  for (let i = from; i < to; i += 1) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / Math.max(1, to - from));
}

/** Goertzel magnitude at one frequency (a one-bin DFT — enough to
 *  compare the fundamental against a semitone away). */
function goertzelMagnitude(
  samples: Float32Array,
  sampleRate: number,
  frequencyHz: number,
): number {
  const k = (2 * Math.PI * frequencyHz) / sampleRate;
  const coefficient = 2 * Math.cos(k);
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < samples.length; i += 1) {
    s0 = samples[i] + coefficient * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return Math.sqrt(s1 * s1 + s2 * s2 - coefficient * s1 * s2);
}

describe('midiToFrequency', () => {
  it('maps the MIDI anchors exactly', () => {
    // GIVEN the standard reference points:
    // WHEN converted,
    // THEN A4 = 440, A3 = 220, E2 (guitar low) ≈ 82.41:
    expect(midiToFrequency(69)).toBeCloseTo(440, 10);
    expect(midiToFrequency(57)).toBeCloseTo(220, 10);
    expect(midiToFrequency(40)).toBeCloseTo(82.4069, 4);
  });

  it('raises one semitone per MIDI step', () => {
    // GIVEN A4 at 440 Hz:
    // WHEN the note above is converted,
    // THEN it is 440 × 2^(1/12):
    expect(midiToFrequency(70)).toBeCloseTo(440 * Math.pow(2, 1 / 12), 10);
  });

  it('rejects out-of-model MIDI values', () => {
    // GIVEN pitches outside the model's range (or non-integers):
    // WHEN converted,
    // THEN a RangeError comes out (the model's contract, same as
    // core/model/pitch.ts):
    expect(() => midiToFrequency(-1)).toThrow(RangeError);
    expect(() => midiToFrequency(128)).toThrow(RangeError);
    expect(() => midiToFrequency(60.5)).toThrow(RangeError);
  });
});

describe('renderPluckedString — the smoke pins', () => {
  it('renders a NON-SILENT buffer of the requested length', () => {
    // GIVEN a pluck spec (A3, 1 s):
    const spec = { frequencyHz: 220, sampleRate: SAMPLE_RATE, durationSec: 1 };

    // WHEN the voice is rendered,
    const samples = renderPluckedString(spec);

    // THEN it is exactly a second long and far from silent:
    expect(samples.length).toBe(SAMPLE_RATE);
    expect(rms(samples)).toBeGreaterThan(0.05);
  });

  it('is DETERMINISTIC — the same spec renders a byte-identical buffer', () => {
    // GIVEN the same spec twice (the seed derives from the pitch):
    const spec = {
      frequencyHz: 196,
      sampleRate: SAMPLE_RATE,
      durationSec: 0.75,
    };

    // WHEN both voices are rendered,
    const first = renderPluckedString(spec);
    const second = renderPluckedString(spec);

    // THEN the buffers are identical sample for sample:
    expect(second.length).toBe(first.length);
    for (let i = 0; i < first.length; i += 1) {
      expect(second[i]).toBe(first[i]);
    }
  });

  it('peaks at the normalization target and decays over time', () => {
    // GIVEN a pluck:
    const samples = renderPluckedString({
      frequencyHz: 220,
      sampleRate: SAMPLE_RATE,
      durationSec: 2,
    });

    // WHEN measured,
    let peak = 0;
    for (const sample of samples) {
      peak = Math.max(peak, Math.abs(sample));
    }

    // THEN the peak is the normalization target (KS levels vary
    // with pitch — normalization keeps the mix honest), and the
    // string DECAYS (the first tenth rings harder than the last):
    expect(peak).toBeCloseTo(PLUCK_PEAK, 6);
    const early = rms(samples, 0, SAMPLE_RATE / 10);
    const late = rms(samples, (9 * SAMPLE_RATE) / 10, samples.length);
    expect(early).toBeGreaterThan(late);
    expect(late).toBeGreaterThan(0);
  });

  it('rings at the fundamental, not a semitone away', () => {
    // GIVEN a pluck at 220 Hz:
    const samples = renderPluckedString({
      frequencyHz: 220,
      sampleRate: SAMPLE_RATE,
      durationSec: 0.5,
    });

    // WHEN the spectrum is probed at the fundamental and a
    // semitone above,
    const fundamental = goertzelMagnitude(samples, SAMPLE_RATE, 220);
    const semitoneUp = goertzelMagnitude(
      samples,
      SAMPLE_RATE,
      220 * Math.pow(2, 1 / 12),
    );

    // THEN the fundamental dominates (the delay-line length IS the
    // period — the pluck cannot ring anywhere else):
    expect(fundamental).toBeGreaterThan(semitoneUp);
  });

  it('honours an explicit seed (different seed → different pluck)', () => {
    // GIVEN two identical specs with different seeds:
    const base = {
      frequencyHz: 330,
      sampleRate: SAMPLE_RATE,
      durationSec: 0.25,
    };

    // WHEN both are rendered,
    const a = renderPluckedString({ ...base, seed: 1 });
    const b = renderPluckedString({ ...base, seed: 1 });
    const c = renderPluckedString({ ...base, seed: 2 });

    // THEN the same seed reproduces exactly; a different seed
    // changes the noise burst (the pluck, not the algorithm):
    expect(a[100]).toBe(b[100]);
    expect(a[100]).not.toBe(c[100]);
  });

  it('rejects invalid specs loudly', () => {
    // GIVEN nonsensical specs:
    // WHEN rendered,
    // THEN a RangeError comes out (no silent zero buffers):
    expect(() =>
      renderPluckedString({
        frequencyHz: 0,
        sampleRate: SAMPLE_RATE,
        durationSec: 1,
      }),
    ).toThrow(RangeError);
    expect(() =>
      renderPluckedString({
        frequencyHz: 220,
        sampleRate: 0,
        durationSec: 1,
      }),
    ).toThrow(RangeError);
    expect(() =>
      renderPluckedString({
        frequencyHz: 220,
        sampleRate: SAMPLE_RATE,
        durationSec: -1,
      }),
    ).toThrow(RangeError);
  });
});

/**
 * P5.13 voice pins (06 §P5.13) — the per-instrument voice knobs, one
 * job each. The margins come from the measured exploration recorded
 * in the lane report (the feedback-weight design was REJECTED there:
 * w > 0.5 turns the voice into repeating noise, not a brighter
 * string — burst smoothing carries brightness instead).
 */
describe('renderPluckedString — the P5.13 voice parameters', () => {
  /** The classic constants AS a voice: this spec must render
   *  byte-identically to the no-voice default (the legacy seam). */
  const CLASSIC_VOICE: PlaybackVoiceParams = {
    profileId: 'classic',
    loopDamping: 0.9932,
    burstSmooth: 0,
    attackSec: 0,
    bodyResonanceHz: 110,
    bodyResonance: 0,
    frequencyDetuneCents: 0,
  };

  function voiceWith(
    overrides: Partial<PlaybackVoiceParams>,
  ): PlaybackVoiceParams {
    return { ...CLASSIC_VOICE, ...overrides };
  }

  it('renders BYTE-IDENTICALLY to the default when the voice IS the classic constants', () => {
    // GIVEN the same spec with and without an explicit classic voice:
    const spec = { frequencyHz: 220, sampleRate: SAMPLE_RATE, durationSec: 1 };

    // WHEN both are rendered,
    const withoutVoice = renderPluckedString(spec);
    const withClassicVoice = renderPluckedString({
      ...spec,
      voice: CLASSIC_VOICE,
    });

    // THEN the buffers are identical sample for sample (the classic
    // path pays nothing for the feature — the pre-P5.13 sound is the
    // default path exactly):
    expect(withClassicVoice.length).toBe(withoutVoice.length);
    for (let i = 0; i < withoutVoice.length; i += 1) {
      expect(withClassicVoice[i]).toBe(withoutVoice[i]);
    }
  });

  it('rings LONGER with higher loop damping (the decay knob does one job)', () => {
    // GIVEN two plucks identical but for damping (short vs long):
    const base = { frequencyHz: 220, sampleRate: SAMPLE_RATE, durationSec: 2 };

    // WHEN measured in the late window (1 s .. 2 s),
    const shortRing = rms(
      renderPluckedString({ ...base, voice: voiceWith({ loopDamping: 0.99 }) }),
      SAMPLE_RATE,
      2 * SAMPLE_RATE,
    );
    const longRing = rms(
      renderPluckedString({
        ...base,
        voice: voiceWith({ loopDamping: 0.997 }),
      }),
      SAMPLE_RATE,
      2 * SAMPLE_RATE,
    );

    // THEN the long-damped voice still rings hard where the short
    // one has all but died (measured ~7× — a comfortable margin):
    expect(longRing).toBeGreaterThan(shortRing * 2);
  });

  it('darkens the excitation with burst smoothing — roundness, NOT decay', () => {
    // GIVEN two plucks identical but for burst smoothing (white vs
    // dark — both at the classic damping so decay is held constant):
    const base = { frequencyHz: 220, sampleRate: SAMPLE_RATE, durationSec: 2 };
    const bright = renderPluckedString({ ...base, voice: voiceWith({}) });
    const dark = renderPluckedString({
      ...base,
      voice: voiceWith({ burstSmooth: 0.8 }),
    });

    // THEN the dark excitation carries relatively less high-harmonic
    // content (the 8th-harmonic-to-fundamental ratio drops — the
    // "rounder, lower harmonics" half) and a relatively stronger
    // fundamental (the roundness reads as body, measured ~1.7×):
    const ratioBright =
      goertzelMagnitude(bright, SAMPLE_RATE, 1760) /
      goertzelMagnitude(bright, SAMPLE_RATE, 220);
    const ratioDark =
      goertzelMagnitude(dark, SAMPLE_RATE, 1760) /
      goertzelMagnitude(dark, SAMPLE_RATE, 220);
    expect(ratioDark).toBeLessThan(ratioBright);
    expect(goertzelMagnitude(dark, SAMPLE_RATE, 220)).toBeGreaterThan(
      goertzelMagnitude(bright, SAMPLE_RATE, 220),
    );
  });

  it('swells the transient with an attack ramp WITHOUT dropping the level', () => {
    // GIVEN a pluck with the fiddle-like 50 ms attack ramp:
    const samples = renderPluckedString({
      frequencyHz: 220,
      sampleRate: SAMPLE_RATE,
      durationSec: 1,
      voice: voiceWith({ attackSec: 0.05 }),
    });

    // THEN the ramp starts from silence (the raised-cosine anchor),
    // the voice still peaks at the normalization target (the ramp
    // runs BEFORE normalization — a swell, not a volume drop), and
    // the signal survives past the ramp window:
    expect(Math.abs(samples[0])).toBeLessThan(1e-9);
    let peak = 0;
    for (const sample of samples) {
      peak = Math.max(peak, Math.abs(sample));
    }
    expect(peak).toBeCloseTo(PLUCK_PEAK, 6);
    expect(rms(samples, SAMPLE_RATE / 2, samples.length)).toBeGreaterThan(0.01);
  });

  it('tilts the spectrum toward the body resonance (gentle coloration)', () => {
    // GIVEN the same 110 Hz pluck with and without a body resonance
    // AT its own pitch (amount 1 = the renderer's ceiling — the
    // measured tilt, not the profile's gentle 0.25..0.5):
    const base = { frequencyHz: 110, sampleRate: SAMPLE_RATE, durationSec: 1 };
    const plain = renderPluckedString({ ...base, voice: voiceWith({}) });
    const resonant = renderPluckedString({
      ...base,
      voice: voiceWith({ bodyResonance: 1, bodyResonanceHz: 110 }),
    });

    // THEN the resonance lifts the band around its center MORE than
    // a far band (the differential tilt — at body frequencies a
    // 2-pole resonator is constant-Q coloration, not a narrow peak;
    // the lane report records the measured shape):
    const bodyMagnitude = goertzelMagnitude(resonant, SAMPLE_RATE, 110);
    const farMagnitude = goertzelMagnitude(resonant, SAMPLE_RATE, 1760);
    const plainBody = goertzelMagnitude(plain, SAMPLE_RATE, 110);
    const plainFar = goertzelMagnitude(plain, SAMPLE_RATE, 1760);
    expect(bodyMagnitude / plainBody).toBeGreaterThan(farMagnitude / plainFar);
    expect(bodyMagnitude).toBeGreaterThan(plainBody);
  });

  it('shifts the RENDERED frequency by the course detune', () => {
    // GIVEN a 220 Hz nominal pluck detuned a full octave (1200 cents
    // — the mechanism at an audible extreme; the profile table stays
    // ≤ 50 cents, pinned in instrumentProfiles.test.ts):
    const samples = renderPluckedString({
      frequencyHz: 220,
      sampleRate: SAMPLE_RATE,
      durationSec: 1,
      voice: voiceWith({ frequencyDetuneCents: 1200 }),
    });

    // THEN it rings at the detuned pitch, not the nominal one (the
    // delay line IS the period — the detune moves it):
    expect(goertzelMagnitude(samples, SAMPLE_RATE, 440)).toBeGreaterThan(
      goertzelMagnitude(samples, SAMPLE_RATE, 220),
    );
  });

  it('is DETERMINISTIC with a voice (same voice → byte-identical buffer)', () => {
    // GIVEN the same spec + voice twice:
    const spec = {
      frequencyHz: 196,
      sampleRate: SAMPLE_RATE,
      durationSec: 0.75,
      voice: voiceWith({
        loopDamping: 0.995,
        burstSmooth: 0.3,
        attackSec: 0.01,
      }),
    };

    // WHEN both are rendered,
    const first = renderPluckedString(spec);
    const second = renderPluckedString(spec);

    // THEN the buffers are identical sample for sample (the voice
    // rides the same seeded pipeline — no hidden state):
    for (let i = 0; i < first.length; i += 1) {
      expect(second[i]).toBe(first[i]);
    }
  });

  it('rejects invalid voice parameters loudly (one RangeError per knob)', () => {
    // GIVEN a base spec and one poisoned knob at a time:
    const base = {
      frequencyHz: 220,
      sampleRate: SAMPLE_RATE,
      durationSec: 0.5,
    };
    const rejects = (voice: Partial<PlaybackVoiceParams>): void => {
      expect(() =>
        renderPluckedString({ ...base, voice: voiceWith(voice) }),
      ).toThrow(RangeError);
    };

    // WHEN rendered,
    // THEN every knob rejects outside its rail (a dead or non-
    // decaying string, an out-of-range tilt, an attack that
    // outlasts the note, a resonance at/above Nyquist, a detune
    // past an octave — playback fails loudly, never silently):
    rejects({ loopDamping: 1 });
    rejects({ loopDamping: 0 });
    rejects({ loopDamping: Number.NaN });
    rejects({ burstSmooth: -0.1 });
    rejects({ burstSmooth: VOICE_BURST_SMOOTH_MAX + 0.01 });
    rejects({ attackSec: -0.01 });
    rejects({ attackSec: 0.5 }); // == durationSec: the attack cannot outlast the note
    rejects({ bodyResonanceHz: 0 });
    rejects({ bodyResonanceHz: SAMPLE_RATE / 2 }); // Nyquist itself is out
    rejects({ bodyResonance: -0.1 });
    rejects({ bodyResonance: VOICE_BODY_RESONANCE_MAX + 0.1 });
    rejects({ frequencyDetuneCents: VOICE_DETUNE_CENTS_MAX + 1 });
    rejects({ frequencyDetuneCents: -VOICE_DETUNE_CENTS_MAX - 1 });
  });
});

describe('playbackGainForDynamics', () => {
  it('maps the TEF dynamics codes onto a linear ramp', () => {
    // GIVEN the eight dynamics codes (0 = fff .. 7 = ppp):
    // WHEN each is mapped,
    // THEN fff is full scale and ppp is the quietest step:
    expect(playbackGainForDynamics(0)).toBeCloseTo(1.0, 10);
    expect(playbackGainForDynamics(7)).toBeCloseTo(0.37, 10);
    expect(playbackGainForDynamics(0)).toBeGreaterThan(
      playbackGainForDynamics(7),
    );
  });

  it('falls back to the model default for absent or invalid codes', () => {
    // GIVEN no dynamics (the model default is code 2) and a poison
    // code:
    // WHEN mapped,
    // THEN both take the default step (playback never crashes on
    // document data):
    expect(playbackGainForDynamics(undefined)).toBeCloseTo(1 - 2 * 0.09, 10);
    expect(playbackGainForDynamics(99)).toBeCloseTo(1 - 2 * 0.09, 10);
  });
});
