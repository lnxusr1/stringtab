/**
 * Metronome click (P4.1; FR-6.2 — "click/metronome").
 *
 * The click is a short damped sine burst — pure DSP, deterministic,
 * zero assets (the mini-spec's offline-safety rule covers the
 * metronome too). Cadence TIMES are timeline concerns (they ride the
 * resolved tempo map + beat grid — see timeline.ts); this module owns
 * the sound and the cadence's vocabulary constants.
 *
 * Judgment calls (FR-6.2 pins nothing beyond "click"):
 *  - The measure head (beat 0) gets the ACCENT click — a higher
 *    pitch + level, the universal metronome convention, and it makes
 *    the loop region audible at a glance.
 *  - Clicks never duck the polyphony cap (the metronome is the
 *    reference, not a garnish).
 */

/** Normal-beat click: pitch (Hz) + peak level + length (s). */
export const CLICK_NORMAL_HZ = 1000;
export const CLICK_NORMAL_PEAK = 0.45;
/** Accented (measure-head) click. */
export const CLICK_ACCENT_HZ = 1500;
export const CLICK_ACCENT_PEAK = 0.7;
/** Shared click length — short enough to never smear the beat. */
export const CLICK_DURATION_SEC = 0.045;
/** 1 ms attack ramp: a sine starting mid-cycle would click. */
const CLICK_ATTACK_SEC = 0.001;

export interface ClickSpec {
  readonly sampleRate: number;
  readonly accent: boolean;
}

/**
 * Render one metronome click: sine × exponential decay, peak
 * normalized, deterministic (no noise term at all).
 *
 * @throws RangeError on a non-positive/integer sampleRate.
 */
export function renderClickBuffer(spec: ClickSpec): Float32Array {
  const { sampleRate, accent } = spec;
  if (!Number.isInteger(sampleRate) || sampleRate <= 0) {
    throw new RangeError(
      `renderClickBuffer: sampleRate must be a positive integer, got ${sampleRate}`,
    );
  }
  const frequencyHz = accent ? CLICK_ACCENT_HZ : CLICK_NORMAL_HZ;
  const peakLevel = accent ? CLICK_ACCENT_PEAK : CLICK_NORMAL_PEAK;
  const sampleCount = Math.max(2, Math.round(CLICK_DURATION_SEC * sampleRate));
  const decayPerSample = Math.pow(0.001, 1 / (CLICK_DURATION_SEC * sampleRate));
  const attackSamples = Math.min(
    Math.round(CLICK_ATTACK_SEC * sampleRate),
    sampleCount,
  );

  const output = new Float32Array(sampleCount);
  let envelope = 1;
  for (let i = 0; i < sampleCount; i += 1) {
    // Exponential decay to ~0.1% at the end; the attack ramp kills
    // the cycle-start click.
    envelope *= decayPerSample;
    let sample =
      peakLevel *
      envelope *
      Math.sin((2 * Math.PI * frequencyHz * i) / sampleRate);
    if (i < attackSamples) {
      sample *= i / attackSamples;
    }
    output[i] = sample;
  }
  return output;
}
